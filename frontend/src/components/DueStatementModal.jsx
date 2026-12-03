import React from 'react';
import { X, FileText } from 'lucide-react';
import PrintWhatsAppActions from './PrintWhatsAppActions';
import StandardizedStatementCard from './StandardizedStatementCard';
import { buildCustomerFinancialStatementWhatsAppText } from '../utils/whatsappShare';
import { formatDate } from '../utils/formatters';
import { useLanguage } from '../context/LanguageContext';

/**
 * Reusable Customer Financial Statement Print Preview & WhatsApp Share Modal.
 * Displays the authoritative backend financial figures in the standardized format.
 */
export default function DueStatementModal({ dueItem, onClose }) {
  const { isTamil } = useLanguage();
  if (!dueItem) return null;

  const isDC = dueItem.vattiType === 'DAILY_COLLECTION' || dueItem.vattiType === 'MEATER';
  const financeTypeLabel =
    dueItem.financeType === 'DAILY COLLECTION' || isDC
      ? 'Daily Collection'
      : dueItem.vattiType === 'DAILY'
      ? 'Daily Finance'
      : 'Monthly Finance';

  const balanceDueInterest =
    dueItem.interestToBePaidRupees !== undefined
      ? dueItem.interestToBePaidRupees
      : dueItem.outstandingInterestRupees || 0;

  const statementPayload = {
    customerName: dueItem.customerName,
    customerMobile: dueItem.customerMobile,
    customerCode: dueItem.customerCode,
    loanCode: dueItem.loanId,
    financeTypeLabel,
    statementDate: new Date(),
    grossPrincipal: dueItem.grossPrincipalRupees ?? dueItem.principalRupees ?? 0,
    lastDuePaidDate: dueItem.lastDuePaidDate || null,
    balanceDueInterest,
    outstandingPrincipal: dueItem.outstandingPrincipalRupees ?? 0,
    outstandingInterest: balanceDueInterest,
    penaltyOutstanding: isDC ? dueItem.penaltyOutstandingRupees || 0 : 0,
    isDailyCollection: isDC,
    totalOutstanding: dueItem.totalOutstandingRupees ?? 0,
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-2 sm:p-4 overflow-y-auto printable-modal-backdrop">
      <div className="bg-white rounded-xl shadow-2xl max-w-2xl w-full border border-slate-200 overflow-hidden my-4 max-h-[92vh] flex flex-col printable-modal-card">
        {/* Top Action Bar */}
        <div className="bg-slate-900 text-white px-4 py-3 sm:px-5 sm:py-3.5 flex items-center justify-between gap-2 no-print shrink-0">
          <div className="flex items-center space-x-2 min-w-0">
            <FileText className="w-5 h-5 text-amber-400 shrink-0" />
            <h3 className="font-bold text-xs sm:text-sm truncate">
              {financeTypeLabel} Statement · {dueItem.loanId}
            </h3>
          </div>
          <div className="flex items-center space-x-2 shrink-0">
            <PrintWhatsAppActions
              onPrint={() => window.print()}
              whatsAppText={() => buildCustomerFinancialStatementWhatsAppText(statementPayload, isTamil)}
            />
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
              aria-label="Close"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Printable Statement Content */}
        <div className="p-4 sm:p-6 overflow-y-auto space-y-4 printable-modal-body">
          <StandardizedStatementCard
            {...statementPayload}
            extraMeta={
              <span>
                Maturity Due: <strong>{formatDate(dueItem.dueDate)}</strong> · Rate: <strong>{dueItem.interestRatePercent}%</strong>
              </span>
            }
          />
          <div className="text-center text-[10px] text-slate-400 pt-2">
            CPN Raja Finance Management System · Official Statement Preview
          </div>
        </div>
      </div>
    </div>
  );
}
