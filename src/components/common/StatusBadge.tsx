import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  HelpCircle,
  Info,
  ShieldCheck,
  XCircle,
} from 'lucide-react';

export type BadgeTone = 'success' | 'info' | 'warning' | 'caution' | 'neutral';

interface StatusBadgeProps {
  tone: BadgeTone;
  label: string;
  icon?: 'check' | 'shield' | 'info' | 'warning' | 'caution' | 'eye' | 'unavailable';
  className?: string;
}

const TONE_CLASSES: Record<BadgeTone, string> = {
  success: 'bg-[#EAF8F0] text-[#0F766E] border-[#A7F3D0]',
  info: 'bg-[#E8FAFA] text-[#0284C7] border-[#BAE6FD]',
  warning: 'bg-[#FFF8E5] text-[#B45309] border-[#FDE68A]',
  caution: 'bg-[#FFF1F0] text-[#DC2626] border-[#FECACA]',
  neutral: 'bg-[#F8FAFC] text-[#475569] border-[#CBD5E1]',
};

export const StatusBadge: React.FC<StatusBadgeProps> = ({
  tone,
  label,
  icon = 'info',
  className = '',
}) => {
  const renderIcon = () => {
    const cls = 'w-3.5 h-3.5 shrink-0';
    switch (icon) {
      case 'check':
        return <CheckCircle2 className={cls} aria-hidden="true" />;
      case 'shield':
        return <ShieldCheck className={cls} aria-hidden="true" />;
      case 'warning':
        return <AlertTriangle className={cls} aria-hidden="true" />;
      case 'caution':
        return <XCircle className={cls} aria-hidden="true" />;
      case 'eye':
        return <Eye className={cls} aria-hidden="true" />;
      case 'unavailable':
        return <HelpCircle className={cls} aria-hidden="true" />;
      default:
        return <Info className={cls} aria-hidden="true" />;
    }
  };

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 ${TONE_CLASSES[tone]} ${className}`}
    >
      {renderIcon()}
      <span>{label}</span>
    </span>
  );
};
