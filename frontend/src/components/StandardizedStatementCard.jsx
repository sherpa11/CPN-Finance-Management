import React from 'react';
import { formatINR, formatDate } from '../utils/formatters';
import { useLanguage } from '../context/LanguageContext';

/**
 * Standardized Customer Financial Statement Summary Card (Part 1 Specification).
 * Renders the exact authoritative backend values in the exact required order:
 * 1. Customer Name
 * 2. Date
 * 3. Principal (Original gross principal)
 * 4. Last Due Paid Date
 * 5. Balance Due Interest
 * --------------------------------
 * 6. Outstanding Principal
 * 7. Outstanding Interest
 * (+ Overdue Penalty displayed separately when applicable for Daily Collection)
 * 8. TOTAL OUTSTANDING
 *    Showing clearly: Outstanding Principal + Outstanding Interest = Total Outstanding
 */
export default function StandardizedStatementCard({
  customerName,
  customerMobile,
  customerCode,
  loanCode,
  financeTypeLabel,
  statementDate = new Date(),
  grossPrincipal = 0,
  lastDuePaidDate = null,
  balanceDueInterest = 0,
  outstandingPrincipal = 0,
  outstandingInterest = 0,
  penaltyOutstanding = 0,
  isDailyCollection = false,
  totalOutstanding = 0,
  extraMeta = null,
}) {
  const { isTamil } = useLanguage();

  const formattedLastPaidDate = lastDuePaidDate
    ? formatDate(lastDuePaidDate)
    : isTamil
    ? 'இன்னும் செலுத்தவில்லை'
    : 'Not Yet Paid';

  const hasSeparatePenalty = isDailyCollection && Number(penaltyOutstanding) > 0;

  return (
    <div className="bg-white border-2 border-slate-800 rounded-xl overflow-hidden print-avoid-break">
      {/* Document Branding Header */}
      <div className="bg-slate-900 text-white print:bg-white print:text-slate-950 print:border-b-2 print:border-slate-900 px-4 py-3 text-center">
        <h2 className="text-lg sm:text-xl font-black tracking-wider uppercase">CPN RAJA</h2>
        <p className="text-[10px] font-bold tracking-[0.2em] uppercase opacity-90">
          FINANCE MANAGEMENT SYSTEM
        </p>
        <p className="text-[11px] font-extrabold uppercase tracking-wider mt-0.5 text-amber-300 print:text-slate-900">
          {isTamil ? 'வாடிக்கையாளர் நிதி அறிக்கை' : 'CUSTOMER FINANCIAL STATEMENT'}
          {financeTypeLabel ? ` · ${financeTypeLabel}` : ''}
        </p>
      </div>

      <div className="p-4 sm:p-5 space-y-4 text-xs sm:text-sm">
        {/* 1. Customer Name & 2. Date */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pb-3 border-b border-slate-200">
          <div>
            <p className="text-[10px] uppercase font-bold tracking-wider text-slate-500">
              {isTamil ? 'வாடிக்கையாளர் பெயர்' : 'Customer Name'}
            </p>
            <p className="text-sm sm:text-base font-extrabold text-slate-950 mt-0.5">
              {customerName || '—'}
            </p>
            {(customerCode || customerMobile || loanCode) && (
              <p className="text-[11px] text-slate-600 font-mono mt-0.5">
                {loanCode ? <span className="font-bold text-blue-700 print:text-slate-900">{loanCode}</span> : null}
                {loanCode && (customerCode || customerMobile) ? ' · ' : ''}
                {customerCode ? `${customerCode}` : ''}
                {customerCode && customerMobile ? ' · ' : ''}
                {customerMobile ? `${customerMobile}` : ''}
              </p>
            )}
          </div>

          <div className="sm:text-right">
            <p className="text-[10px] uppercase font-bold tracking-wider text-slate-500">
              {isTamil ? 'தேதி' : 'Date'}
            </p>
            <p className="text-sm font-bold text-slate-900 font-mono mt-0.5">
              {formatDate(statementDate)}
            </p>
            {extraMeta && <div className="text-[11px] text-slate-600 mt-0.5">{extraMeta}</div>}
          </div>
        </div>

        {/* 3. Principal, 4. Last Due Paid Date, 5. Balance Due Interest */}
        <div className="space-y-2 text-xs sm:text-sm">
          <div className="flex items-center justify-between py-1">
            <span className="font-semibold text-slate-700">
              {isTamil ? 'அசல் தொகை (Principal)' : 'Principal'}
            </span>
            <span className="font-mono font-bold text-slate-950 text-sm sm:text-base">
              {formatINR(grossPrincipal)}
            </span>
          </div>

          <div className="flex items-center justify-between py-1">
            <span className="font-semibold text-slate-700">
              {isTamil ? 'கடைசி தவணை செலுத்திய தேதி (Last Due Paid Date)' : 'Last Due Paid Date'}
            </span>
            <span className="font-mono font-bold text-slate-900">
              {formattedLastPaidDate}
            </span>
          </div>

          <div className="flex items-center justify-between py-1">
            <span className="font-semibold text-slate-700">
              {isTamil ? 'செலுத்த வேண்டிய வட்டி (Balance Due Interest)' : 'Balance Due Interest'}
            </span>
            <span className={`font-mono font-bold text-sm sm:text-base ${Number(balanceDueInterest) > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
              {formatINR(balanceDueInterest)}
            </span>
          </div>
        </div>

        {/* Clean Dashed Separator */}
        <div className="border-t-2 border-dashed border-slate-300 my-2" />

        {/* 6. Outstanding Principal, 7. Outstanding Interest, (Penalty if DC), 8. Total Outstanding */}
        <div className="space-y-2 text-xs sm:text-sm">
          <div className="flex items-center justify-between py-1">
            <span className="font-semibold text-slate-700">
              {isTamil ? 'நிலுவை அசல் (Outstanding Principal)' : 'Outstanding Principal'}
            </span>
            <span className="font-mono font-bold text-slate-950">
              {formatINR(outstandingPrincipal)}
            </span>
          </div>

          <div className="flex items-center justify-between py-1">
            <span className="font-semibold text-slate-700">
              {isTamil ? 'நிலுவை வட்டி (Outstanding Interest)' : 'Outstanding Interest'}
            </span>
            <span className={`font-mono font-bold ${Number(outstandingInterest) > 0 ? 'text-rose-700' : 'text-slate-900'}`}>
              {formatINR(outstandingInterest)}
            </span>
          </div>

          {hasSeparatePenalty && (
            <div className="flex items-center justify-between py-1 bg-rose-50/70 px-2.5 rounded border border-rose-200 print:bg-transparent print:border-slate-300">
              <span className="font-semibold text-rose-800 print:text-slate-900">
                {isTamil ? 'தாமத அபராதம் (Overdue Penalty)' : 'Overdue Penalty'}
              </span>
              <span className="font-mono font-bold text-rose-800 print:text-slate-950">
                {formatINR(penaltyOutstanding)}
              </span>
            </div>
          )}
        </div>

        {/* Highlighted Final Total Outstanding Box */}
        <div className="bg-slate-900 text-white print:bg-slate-100 print:text-slate-950 print:border-2 print:border-slate-900 rounded-lg p-3.5 mt-2">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
            <span className="text-xs sm:text-sm font-black uppercase tracking-wider">
              {isTamil ? 'மொத்த நிலுவை (TOTAL OUTSTANDING)' : 'TOTAL OUTSTANDING'}
            </span>
            <span className="text-lg sm:text-xl font-black font-mono text-amber-300 print:text-slate-950">
              {formatINR(totalOutstanding)}
            </span>
          </div>
          <p className="text-[10px] sm:text-[11px] font-mono text-slate-300 print:text-slate-700 mt-1 border-t border-slate-700 print:border-slate-300 pt-1">
            {hasSeparatePenalty
              ? `Outstanding Principal (${formatINR(outstandingPrincipal)}) + Outstanding Interest (${formatINR(outstandingInterest)}) + Overdue Penalty (${formatINR(penaltyOutstanding)}) = ${formatINR(totalOutstanding)}`
              : `Outstanding Principal (${formatINR(outstandingPrincipal)}) + Outstanding Interest (${formatINR(outstandingInterest)}) = ${formatINR(totalOutstanding)}`}
          </p>
        </div>
      </div>
    </div>
  );
}
