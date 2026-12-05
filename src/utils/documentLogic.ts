import JSZip from 'jszip';
import type { DocumentProtectionMode } from '../types/docveil';

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function encodeXmlEntities(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function applyTextProtection(
  sourceText: string,
  terms: string[],
  mode: DocumentProtectionMode
): { outputText: string; replacedCount: number; unreplacedTerms: string[] } {
  const uniqueTerms = Array.from(
    new Set(terms.map((t) => t.trim()).filter((t) => t.length > 0))
  ).sort((a, b) => b.length - a.length);

  if (uniqueTerms.length === 0) {
    return { outputText: sourceText, replacedCount: 0, unreplacedTerms: [] };
  }

  let output = sourceText;
  let replacedCount = 0;
  const unreplacedTerms: string[] = [];

  for (const term of uniqueTerms) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, 'g');
    const matches = output.match(regex);
    if (!matches || matches.length === 0) {
      unreplacedTerms.push(term);
      continue;
    }
    replacedCount += matches.length;
    output = output.replace(
      regex,
      mode === 'redact' ? '[REDACTED]' : `<<HIGHLIGHTED: ${term}>>`
    );
  }

  return {
    outputText: output,
    replacedCount,
    unreplacedTerms,
  };
}

interface XmlRunNode {
  fullMatchStart: number;
  fullMatchEnd: number;
  openTag: string;
  decodedText: string;
  closeTag: string;
}

function replaceTermsInsideParagraphXml(
  paragraphXml: string,
  sortedTerms: string[],
  mode: DocumentProtectionMode
): { xml: string; foundTerms: Set<string>; replacedHits: number } {
  const wtRegex = /(<w:t(?:\s[^>]*)?>)([^<]*)(<\/w:t>)/g;
  const runs: XmlRunNode[] = [];

  for (const m of paragraphXml.matchAll(wtRegex)) {
    if (m.index === undefined) continue;
    runs.push({
      fullMatchStart: m.index,
      fullMatchEnd: m.index + m[0].length,
      openTag: m[1],
      decodedText: decodeXmlEntities(m[2]),
      closeTag: m[3],
    });
  }

  if (runs.length === 0) {
    return { xml: paragraphXml, foundTerms: new Set(), replacedHits: 0 };
  }

  const foundTerms = new Set<string>();
  let replacedHits = 0;

  // Build run character map across paragraph
  let runTexts = runs.map((r) => r.decodedText);

  for (const term of sortedTerms) {
    let combined = runTexts.join('');
    let searchFrom = 0;

    while (true) {
      const idx = combined.indexOf(term, searchFrom);
      if (idx === -1) break;

      foundTerms.add(term);
      replacedHits += 1;
      const matchStart = idx;
      const matchEnd = idx + term.length;
      const replacement =
        mode === 'redact' ? '[REDACTED]' : `[HIGHLIGHTED: ${term}]`;

      // Map matchStart..matchEnd across runTexts
      let cursor = 0;
      let inserted = false;
      const nextRunTexts: string[] = [];

      for (const txt of runTexts) {
        const rStart = cursor;
        const rEnd = cursor + txt.length;
        cursor = rEnd;

        if (rEnd <= matchStart || rStart >= matchEnd) {
          nextRunTexts.push(txt);
        } else {
          const beforeLen = Math.max(0, matchStart - rStart);
          const afterStart = Math.max(0, matchEnd - rStart);
          const prefix = txt.slice(0, beforeLen);
          const suffix = txt.slice(afterStart);
          if (!inserted) {
            nextRunTexts.push(`${prefix}${replacement}${suffix}`);
            inserted = true;
          } else {
            nextRunTexts.push(`${prefix}${suffix}`);
          }
        }
      }

      runTexts = nextRunTexts;
      combined = runTexts.join('');
      searchFrom = matchStart + replacement.length;
    }
  }

  if (replacedHits === 0) {
    return { xml: paragraphXml, foundTerms, replacedHits: 0 };
  }

  // Reconstruct paragraph XML preserving exact tags & attributes
  let rebuilt = '';
  let lastPos = 0;
  for (let i = 0; i < runs.length; i++) {
    const r = runs[i];
    rebuilt += paragraphXml.slice(lastPos, r.fullMatchStart);
    const updatedText = runTexts[i];
    const needsSpaceAttr =
      (updatedText.startsWith(' ') || updatedText.endsWith(' ')) &&
      !r.openTag.includes('xml:space=');
    const openTag = needsSpaceAttr
      ? r.openTag.replace('<w:t', '<w:t xml:space="preserve"')
      : r.openTag;
    rebuilt += `${openTag}${encodeXmlEntities(updatedText)}${r.closeTag}`;
    lastPos = r.fullMatchEnd;
  }
  rebuilt += paragraphXml.slice(lastPos);

  return { xml: rebuilt, foundTerms, replacedHits };
}

export async function processDocxZipModification(
  rawBytes: Uint8Array,
  terms: string[],
  mode: DocumentProtectionMode
): Promise<{
  modifiedBytes: Uint8Array;
  replacedHits: number;
  unreplacedTerms: string[];
}> {
  const uniqueTerms = Array.from(
    new Set(terms.map((t) => t.trim()).filter((t) => t.length > 0))
  ).sort((a, b) => b.length - a.length);

  const zip = await JSZip.loadAsync(rawBytes);
  const xmlPaths = Object.keys(zip.files).filter((name) =>
    /^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$/i.test(name)
  );

  const matchedTerms = new Set<string>();
  let totalHits = 0;

  for (const xmlPath of xmlPaths) {
    const fileEntry = zip.file(xmlPath);
    if (!fileEntry) continue;
    const xmlStr = await fileEntry.async('string');

    const paragraphRegex = /<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g;
    let outXml = '';
    let lastIndex = 0;
    let fileChanged = false;

    for (const pMatch of xmlStr.matchAll(paragraphRegex)) {
      if (pMatch.index === undefined) continue;
      outXml += xmlStr.slice(lastIndex, pMatch.index);
      const res = replaceTermsInsideParagraphXml(pMatch[0], uniqueTerms, mode);
      outXml += res.xml;
      if (res.replacedHits > 0) {
        fileChanged = true;
        totalHits += res.replacedHits;
        res.foundTerms.forEach((t) => matchedTerms.add(t));
      }
      lastIndex = pMatch.index + pMatch[0].length;
    }
    outXml += xmlStr.slice(lastIndex);

    if (fileChanged) {
      zip.file(xmlPath, outXml);
    }
  }

  const unreplacedTerms = uniqueTerms.filter((t) => !matchedTerms.has(t));
  const modifiedBytes = await zip.generateAsync({ type: 'uint8array' });

  return {
    modifiedBytes,
    replacedHits: totalHits,
    unreplacedTerms,
  };
}
