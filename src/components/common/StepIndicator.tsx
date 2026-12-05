import React from 'react';
import { Check } from 'lucide-react';
import type { WorkflowStep } from '../../types/docveil';

interface StepItem {
  id: WorkflowStep;
  label: string;
}

const DEFAULT_STEPS: StepItem[] = [
  { id: 'select', label: 'Select' },
  { id: 'scan', label: 'Scan' },
  { id: 'review', label: 'Review' },
  { id: 'protect', label: 'Protect' },
  { id: 'verify', label: 'Verify' },
  { id: 'report', label: 'Report' },
];

interface StepIndicatorProps {
  currentStep: WorkflowStep;
  steps?: StepItem[];
}

export const StepIndicator: React.FC<StepIndicatorProps> = ({
  currentStep,
  steps = DEFAULT_STEPS,
}) => {
  const currentIdx = steps.findIndex((s) => s.id === currentStep);

  return (
    <nav aria-label="Workflow progress" className="w-full overflow-x-auto pb-1">
      <ol className="flex items-center gap-1.5 sm:gap-2 min-w-max">
        {steps.map((step, index) => {
          const isCompleted = index < currentIdx;
          const isCurrent = index === currentIdx;

          return (
            <li key={step.id} className="flex items-center gap-1.5 sm:gap-2">
              <div
                className={`flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                  isCurrent
                    ? 'bg-[#E8FAFA] border-[#0EA5E9] text-[#0F172A]'
                    : isCompleted
                    ? 'bg-[#EAF8F0] border-[#A7F3D0] text-[#0F766E]'
                    : 'bg-white border-[#DCE8F5] text-[#64748B]'
                }`}
                aria-current={isCurrent ? 'step' : undefined}
              >
                <span
                  className={`inline-flex h-5 w-5 items-center justify-center rounded-full text-xs font-semibold tabular-nums ${
                    isCurrent
                      ? 'bg-[#0EA5E9] text-white'
                      : isCompleted
                      ? 'bg-[#0D9488] text-white'
                      : 'bg-[#EAF4FF] text-[#475569]'
                  }`}
                >
                  {isCompleted ? <Check className="w-3 h-3" aria-hidden="true" /> : index + 1}
                </span>
                <span>{step.label}</span>
              </div>
              {index < steps.length - 1 && (
                <span className="text-[#94A3B8] text-xs select-none" aria-hidden="true">
                  →
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
};
