import React, { useState } from 'react';
import {
  X,
  AlertTriangle,
  Trash2,
  ShieldAlert,
  Archive,
  Info,
  Calendar,
  User,
  DollarSign,
  CheckCircle,
} from 'lucide-react';
import { formatINR, formatDate } from '../utils/formatters';
import { useLanguage } from '../context/LanguageContext';
import api from '../api';

export default function DeleteFinanceModal({
  isOpen,
  onClose,
  target,
  type = 'MONTHLY',
  onSuccess,
}) {
  if (!isOpen || !target) return null;
  const { t, isTamil } = useLanguage();

  const isDC = type === 'DAILY_COLLECTION';
  const isDaily = type === 'DAILY';

  // Determine if record has dependent collections / payments
  let hasDependentRecords = false;
  let dependentCount = 0;

  if (isDC) {
    const totalCollected = Number(target.totalCollectedRupees || 0) || Number((target.totalCollectedPaise || 0) / 100);
    const paidDays = Number(target.totalPaidDays || target.daysCompleted || 0);
    hasDependentRecords = totalCollected > 0 || paidDays > 0;
    dependentCount = paidDays;
  } else {
    const totalPrincipalPaid = Number(target.totalPrincipalPaidRupees || 0) || Number((target.totalPrincipalPaidPaise || 0) / 100);
    const renewals = Number(target.renewalCount || 0);
    hasDependentRecords = totalPrincipalPaid > 0 || renewals > 0;
    dependentCount = renewals + (totalPrincipalPaid > 0 ? 1 : 0);
  }

  // Form State
  const [reasonCategory, setReasonCategory] = useState('Duplicate Entry');
  const [customRemarks, setCustomRemarks] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Values extraction
  const customerName = target.customerName || target.customerId?.name || '—';
  const recordId = isDC ? target.accountId : target.loanId;
  const principalAmount = isDC
    ? (target.grossPrincipalRupees || (target.grossPrincipalPaise || 0) / 100)
    : ((target.grossPrincipalPaise || target.principalPaise || 0) / 100);
  const disbursementDate = target.startDate || target.originalLoanDate;
  const upfrontInterest = (target.upfrontInterestPaise || 0) / 100;
  const netCashDisbursed = isDC
    ? ((target.netDisbursementPaise || 0) / 100 || Math.max(0, principalAmount - upfrontInterest))
    : ((target.netDisbursementPaise || 0) / 100 || Math.max(0, principalAmount - upfrontInterest));
  const outstandingBalance = (target.outstandingPrincipalPaise || 0) / 100;

  // Specific counts
  const renewalsCount = Number(target.renewalCount || 0);
  const dailyPaymentsCount = Number(target.totalPaidDays || target.daysCompleted || 0);
  const penaltyTransactionsCount = target.penaltyPaidPaise > 0 || target.cumulativePenaltyPaise > 0 ? 1 : 0;
  const collectionsCount = target.collectionsCount !== undefined
    ? target.collectionsCount
    : (target.totalPrincipalPaidPaise > 0 ? 1 : 0);

  const handleConfirmDelete = async () => {
    setError('');
    setSuccessMsg('');
    setSubmitting(true);

    const fullReason = `${reasonCategory}${customRemarks ? ` - ${customRemarks.trim()}` : ''}`;

    try {
      let res;
      if (isDC) {
        res = await api.delete(`/daily-collections/${target._id}`, {
          data: { reason: fullReason },
        });
      } else {
        res = await api.delete(`/loans/${target._id}`, {
          data: { reason: fullReason },
        });
      }

      if (res.data?.success) {
        const msg = res.data.message || (hasDependentRecords
          ? t('deleteFinanceModal.reversalTitle', 'Record safely reversed and archived.')
          : t('deleteFinanceModal.cleanDeleteTitle', 'Record deleted successfully.'));
        setSuccessMsg(msg);
        setTimeout(() => {
          if (onSuccess) onSuccess(res.data);
          onClose();
        }, 600);
      } else {
        setError(res.data?.message || 'Failed to delete record.');
      }
    } catch (err) {
      console.error('Delete error:', err);
      setError(err.response?.data?.message || 'Error occurred while deleting record.');
    } finally {
      setSubmitting(false);
    }
  };

  const modalTitle = isDC
    ? t('deleteFinanceModal.titleDC', 'Delete Daily Collection Account')
    : isDaily
    ? t('deleteFinanceModal.titleDaily', 'Delete Daily Finance Loan')
    : t('deleteFinanceModal.titleMonthly', 'Delete Monthly Finance Loan');

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-xl overflow-hidden animate-in fade-in zoom-in-95 duration-200">
        {/* Header */}
        <div className="bg-rose-900 text-white px-6 py-4 flex items-center justify-between">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-xl bg-rose-600/30 border border-rose-500/40 flex items-center justify-center text-rose-300">
              <Trash2 className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <h2 className="text-base sm:text-lg font-bold">{modalTitle}</h2>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-white/20 text-white border border-white/30">
                  {recordId}
                </span>
              </div>
              <p className="text-xs text-rose-200">
                {t('deleteFinanceModal.subtitle', 'Review account details, dependent transactions, and specify a reason before deletion.')}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-rose-200 hover:text-white p-1 rounded-lg hover:bg-rose-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-4 max-h-[80vh] overflow-y-auto">
          {error && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-red-700 text-xs flex items-center space-x-2">
              <AlertTriangle className="w-4 h-4 shrink-0 text-red-500" />
              <span>{error}</span>
            </div>
          )}

          {successMsg && (
            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-700 text-xs flex items-center space-x-2">
              <CheckCircle className="w-4 h-4 shrink-0 text-emerald-500" />
              <span>{successMsg}</span>
            </div>
          )}

          {/* Deletion Mode Indicator */}
          {hasDependentRecords ? (
            <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl text-xs space-y-1">
              <div className="flex items-center space-x-2 text-amber-800 font-bold">
                <Archive className="w-4 h-4 text-amber-600" />
                <span>{t('deleteFinanceModal.reversalTitle', 'Controlled Reversal & Archive')}</span>
              </div>
              <p className="text-amber-700 text-[11px] leading-relaxed">
                {t(
                  'deleteFinanceModal.reversalDesc',
                  'This record has {count} dependent financial transactions. To preserve audit and double-entry accounting integrity, it will be safely reversed and archived without corrupting ledger history.'
                ).replace('{count}', String(dependentCount))}
              </p>
            </div>
          ) : (
            <div className="p-3.5 bg-blue-50 border border-blue-200 rounded-xl text-xs space-y-1">
              <div className="flex items-center space-x-2 text-blue-800 font-bold">
                <ShieldAlert className="w-4 h-4 text-blue-600" />
                <span>{t('deleteFinanceModal.cleanDeleteTitle', 'Clean Safe Deletion')}</span>
              </div>
              <p className="text-blue-700 text-[11px] leading-relaxed">
                {t(
                  'deleteFinanceModal.cleanDeleteDesc',
                  'No subsequent collections or payments exist. The initial disbursement and upfront interest will be cleanly rolled back, customer balances restored, and this duplicate entry permanently deleted.'
                )}
              </p>
            </div>
          )}

          {/* Confirmation Details Card */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
            <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider">
              {isDC ? 'Daily Collection Account Summary' : 'Loan Record Summary'}
            </h4>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <span className="text-slate-500 block text-[11px]">{t('deleteFinanceModal.borrower', 'Borrower Name')}:</span>
                <span className="font-bold text-slate-900">{customerName}</span>
              </div>
              <div>
                <span className="text-slate-500 block text-[11px]">
                  {isDC ? t('deleteFinanceModal.accountId', 'Account ID') : t('deleteFinanceModal.loanId', 'Loan ID')}:
                </span>
                <span className="font-mono font-bold text-slate-900">{recordId}</span>
              </div>
              <div>
                <span className="text-slate-500 block text-[11px]">{t('deleteFinanceModal.principalAmount', 'Principal Amount')}:</span>
                <span className="font-mono font-bold text-slate-900">{formatINR(principalAmount)}</span>
              </div>
              <div>
                <span className="text-slate-500 block text-[11px]">
                  {isDC ? t('deleteFinanceModal.startDate', 'Start Date') : t('deleteFinanceModal.disbursementDate', 'Disbursement Date')}:
                </span>
                <span className="font-bold text-slate-900">{formatDate(disbursementDate)}</span>
              </div>

              {isDC ? (
                <>
                  <div>
                    <span className="text-slate-500 block text-[11px]">{t('deleteFinanceModal.upfrontInterest', 'Upfront Interest')}:</span>
                    <span className="font-mono font-bold text-rose-700">{formatINR(upfrontInterest)}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[11px]">{t('deleteFinanceModal.netCashDisbursed', 'Net Cash Disbursed')}:</span>
                    <span className="font-mono font-bold text-emerald-700">{formatINR(netCashDisbursed)}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[11px]">{t('deleteFinanceModal.dailyPaymentsCount', 'Daily Payments Recorded')}:</span>
                    <span className="font-mono font-bold text-indigo-700">{dailyPaymentsCount}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[11px]">{t('deleteFinanceModal.outstandingBalance', 'Current Outstanding Balance')}:</span>
                    <span className="font-mono font-bold text-amber-900">{formatINR(outstandingBalance)}</span>
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <span className="text-slate-500 block text-[11px]">{t('deleteFinanceModal.collectionsCount', 'Collections Recorded')}:</span>
                    <span className="font-mono font-bold text-indigo-700">{collectionsCount}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[11px]">{t('deleteFinanceModal.renewalsCount', 'Renewals Recorded')}:</span>
                    <span className="font-mono font-bold text-indigo-700">{renewalsCount}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[11px]">{t('deleteFinanceModal.outstandingBalance', 'Current Outstanding Balance')}:</span>
                    <span className="font-mono font-bold text-amber-900">{formatINR(outstandingBalance)}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[11px]">{t('deleteFinanceModal.status', 'Current Status')}:</span>
                    <span className="font-bold text-slate-800">{target.status || 'ACTIVE'}</span>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Reason Selection */}
          <div className="space-y-2">
            <label className="block text-xs font-bold text-slate-700">
              {t('deleteFinanceModal.reasonLabel', 'Reason for Deletion *')}
            </label>
            <select
              value={reasonCategory}
              onChange={(e) => setReasonCategory(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-bold text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-rose-500"
            >
              <option value="Duplicate Entry">{t('deleteFinanceModal.reasonDuplicate', 'Duplicate Entry (நகல் பதிவு)')}</option>
              <option value="Incorrect Data Entry">{t('deleteFinanceModal.reasonError', 'Incorrect Data Entry (தவறான பதிவு)')}</option>
              <option value="Customer Cancelled">{t('deleteFinanceModal.reasonCancelled', 'Customer Cancelled (வாடிக்கையாளர் ரத்து)')}</option>
              <option value="Other">{t('deleteFinanceModal.reasonOther', 'Other / Custom Reason (பிற காரணம்)')}</option>
            </select>
          </div>

          {/* Additional Remarks */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              {t('deleteFinanceModal.additionalRemarks', 'Additional Notes / Remarks (Optional)')}
            </label>
            <textarea
              rows="2"
              value={customRemarks}
              onChange={(e) => setCustomRemarks(e.target.value)}
              placeholder="e.g. Accidental duplicate creation by user, rolling back disbursement."
              className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-rose-500"
            />
          </div>

          {/* Actions */}
          <div className="pt-3 border-t border-slate-200 flex items-center justify-end space-x-3">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="px-4 py-2 border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-bold transition-colors cursor-pointer"
            >
              {t('deleteFinanceModal.cancel', 'Cancel')}
            </button>
            <button
              type="button"
              onClick={handleConfirmDelete}
              disabled={submitting}
              className="px-5 py-2 bg-rose-600 hover:bg-rose-500 text-white rounded-xl text-xs font-bold shadow-md shadow-rose-600/20 transition-all flex items-center space-x-1.5 cursor-pointer disabled:opacity-50"
            >
              <Trash2 className="w-4 h-4" />
              <span>
                {submitting
                  ? t('deleteFinanceModal.processing', 'Processing Deletion...')
                  : hasDependentRecords
                  ? t('deleteFinanceModal.confirmReversal', 'Confirm & Reverse Record')
                  : t('deleteFinanceModal.confirmHardDelete', 'Confirm & Delete Record')}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
