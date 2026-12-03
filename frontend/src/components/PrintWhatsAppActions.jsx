import React from 'react';
import { Printer } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { openWhatsAppShare } from '../utils/whatsappShare';

/**
 * Recognizable official WhatsApp phone-in-bubble vector icon
 */
export function WhatsAppIcon({ className = 'w-4 h-4' }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      className={className}
      aria-hidden="true"
    >
      <path d="M12.031 2C6.506 2 2.028 6.478 2.028 12.003c0 1.763.461 3.485 1.337 5.002L2 22l5.119-1.342a9.95 9.95 0 0 0 4.912 1.298h.004c5.524 0 10.002-4.478 10.002-10.003C22.037 6.478 17.555 2 12.031 2zm5.815 14.209c-.244.688-1.416 1.318-1.979 1.404-.503.076-1.158.108-1.869-.118-.43-.136-.982-.32-1.693-.627-2.978-1.287-4.922-4.294-5.07-4.492-.149-.197-1.21-1.611-1.21-3.074 0-1.463.767-2.182 1.038-2.48.272-.298.594-.372.792-.372.198 0 .396.002.569.011.183.009.428-.07.669.51.247.594.841 2.056.915 2.205.074.149.124.322.025.52-.099.197-.149.322-.297.495-.148.174-.312.388-.446.52-.148.149-.303.31-.13.608.173.297.771 1.273 1.656 2.062 1.138 1.015 2.098 1.329 2.395 1.477.297.149.47.124.644-.074.174-.198.742-.867.94-1.164.198-.298.396-.248.668-.149.272.099 1.733.817 2.03.966.297.149.495.223.569.347.074.124.074.718-.17 1.406z" />
    </svg>
  );
}

/**
 * Standardized [ Print ] [ WhatsApp Share ] action pair used across the entire system.
 * Always positioned side by side with consistent styling and responsive behavior.
 */
export default function PrintWhatsAppActions({
  onPrint,
  whatsAppText,
  onWhatsAppClick,
  printLabel,
  whatsAppLabel,
  compact = false,
  disabled = false,
  className = '',
}) {
  const { isTamil } = useLanguage();

  const handlePrintClick = (e) => {
    if (e) e.stopPropagation();
    if (onPrint) {
      onPrint();
    } else {
      window.print();
    }
  };

  const handleWhatsAppClick = (e) => {
    if (e) e.stopPropagation();
    if (onWhatsAppClick) {
      onWhatsAppClick();
      return;
    }
    const text = typeof whatsAppText === 'function' ? whatsAppText() : whatsAppText;
    if (text) {
      openWhatsAppShare(text);
    }
  };

  const resolvedPrintLabel = printLabel || (isTamil ? 'அச்சிடு' : 'Print');
  const resolvedWhatsAppLabel = whatsAppLabel || (isTamil ? 'வாட்ஸ்அப் பகிர்வு' : 'WhatsApp Share');

  if (compact) {
    return (
      <div className={`inline-flex items-center gap-1.5 no-print ${className}`}>
        <button
          type="button"
          onClick={handlePrintClick}
          disabled={disabled}
          title={resolvedPrintLabel}
          className="inline-flex items-center space-x-1 px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-white rounded text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50"
        >
          <Printer className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden sm:inline">{resolvedPrintLabel}</span>
        </button>
        <button
          type="button"
          onClick={handleWhatsAppClick}
          disabled={disabled}
          title={`${resolvedWhatsAppLabel} (Text)`}
          className="inline-flex items-center space-x-1 px-2.5 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50"
        >
          <WhatsAppIcon className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden sm:inline">{isTamil ? 'வாட்ஸ்அப்' : 'WhatsApp'}</span>
        </button>
      </div>
    );
  }

  return (
    <div className={`inline-flex flex-wrap items-center gap-2 no-print ${className}`}>
      <button
        type="button"
        onClick={handlePrintClick}
        disabled={disabled}
        className="flex items-center justify-center space-x-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold rounded-lg shadow-sm transition-colors cursor-pointer min-h-[36px] disabled:opacity-50"
      >
        <Printer className="w-4 h-4 shrink-0" />
        <span>{resolvedPrintLabel}</span>
      </button>
      <button
        type="button"
        onClick={handleWhatsAppClick}
        disabled={disabled}
        title="Share formatted financial summary text via WhatsApp"
        className="flex items-center justify-center space-x-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-lg shadow-sm transition-colors cursor-pointer min-h-[36px] disabled:opacity-50"
      >
        <WhatsAppIcon className="w-4 h-4 shrink-0" />
        <span>{resolvedWhatsAppLabel}</span>
      </button>
    </div>
  );
}
