import React from 'react';
import { formatDateTime } from '../utils/formatters';

/**
 * Standardized CPN RAJA official document header for all printable statements,
 * receipts, ledgers, schedules, and financial reports.
 */
export default function PrintHeader({
  subtitle = 'CUSTOMER FINANCIAL STATEMENT',
  documentCode = '',
  generatedDate = new Date(),
  compact = false,
  alwaysVisible = true,
}) {
  return (
    <div
      className={`${alwaysVisible ? '' : 'hidden print:block'} text-center border-b-2 border-slate-900 ${
        compact ? 'pb-2.5 mb-3' : 'pb-3.5 mb-4'
      } print-avoid-break`}
    >
      <h1 className={`${compact ? 'text-lg sm:text-xl' : 'text-xl sm:text-2xl'} font-black text-slate-950 tracking-wider uppercase`}>
        CPN RAJA
      </h1>
      <p className="text-[10px] sm:text-[11px] font-bold text-slate-700 uppercase tracking-[0.2em]">
        FINANCE MANAGEMENT SYSTEM
      </p>
      <p className="text-xs font-extrabold text-slate-900 uppercase tracking-wider mt-1">
        {subtitle}
        {documentCode ? ` · ${documentCode}` : ''}
      </p>
      {generatedDate && (
        <p className="text-[10px] text-slate-500 mt-0.5 font-mono">
          Generated on {formatDateTime(generatedDate)}
        </p>
      )}
    </div>
  );
}
