import React, { useState, useEffect } from 'react';
import {
  X,
  Edit2,
  Calendar,
  AlertCircle,
  CheckCircle,
  HelpCircle,
  DollarSign,
  Layers,
  Clock,
  Save,
  ArrowRight,
} from 'lucide-react';
import { formatINR, formatDate } from '../utils/formatters';
import SearchableCustomerSelect from './SearchableCustomerSelect';
import { useLanguage } from '../context/LanguageContext';
import api from '../api';

export default function EditLoanModal({
  isOpen,
  onClose,
  loan,
  customers = [],
  onSuccess,
}) {
  if (!isOpen || !loan) return null;
  const { t, isTamil } = useLanguage();

  const isDaily = loan.vattiType === 'DAILY';
  const periodLabel = isDaily ? '10 Days' : '1 Month';

  // Form Fields Initialized from loan
  const [selectedCustomerId, setSelectedCustomerId] = useState(
    loan.customerId?._id || loan.customerId || ''
  );
  const [startDate, setStartDate] = useState(() => {
    if (!loan.startDate) return new Date().toISOString().split('T')[0];
    const d = new Date(loan.startDate);
    return isNaN(d.getTime()) ? new Date().toISOString().split('T')[0] : d.toISOString().split('T')[0];
  });
  const [dueDate, setDueDate] = useState(() => {
    if (!loan.dueDate) return '';
    const d = new Date(loan.dueDate);
    return isNaN(d.getTime()) ? '' : d.toISOString().split('T')[0];
  });

  const [grossPrincipal, setGrossPrincipal] = useState(
    String((loan.grossPrincipalPaise || loan.principalPaise || 0) / 100)
  );
  const [interestRatePercent, setInterestRatePercent] = useState(
    String(loan.interestRatePercent ?? (isDaily ? 3.0 : 2.0))
  );

  const initialUpfront = (loan.upfrontInterestPaise || 0) / 100;
  const [isCustomUpfront, setIsCustomUpfront] = useState(false);
  const [upfrontInterest, setUpfrontInterest] = useState(String(initialUpfront));

  const [isCustomRenewalInterest, setIsCustomRenewalInterest] = useState(
    loan.renewalInterestPaise !== undefined && loan.renewalInterestPaise !== null
  );
  const [renewalInterestAmount, setRenewalInterestAmount] = useState(
    loan.renewalInterestPaise !== undefined ? String(loan.renewalInterestPaise / 100) : ''
  );

  const [completedRenewals, setCompletedRenewals] = useState(
    String(loan.renewalCount ?? 0)
  );
  const [status, setStatus] = useState(loan.status || 'ACTIVE');
  const [remarks, setRemarks] = useState(loan.remarks || '');

  // UI state
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Auto-calculated Upfront Interest
  const autoUpfrontInterest =
    grossPrincipal && interestRatePercent
      ? Math.round((Number(grossPrincipal) * Number(interestRatePercent)) / 100)
      : 0;

  const effectiveUpfrontInterest = isCustomUpfront
    ? Number(upfrontInterest || 0)
    : autoUpfrontInterest;

  const effectiveNetDisbursed = Math.max(
    0,
    Number(grossPrincipal || 0) - effectiveUpfrontInterest
  );

  // Auto-calculated Renewal Interest (based on gross principal)
  const autoRenewalInterest =
    grossPrincipal && interestRatePercent
      ? Math.round((Number(grossPrincipal) * Number(interestRatePercent)) / 100)
      : 0;

  const effectiveRenewalInterest = isCustomRenewalInterest
    ? Number(renewalInterestAmount || 0)
    : autoRenewalInterest;

  // Quick Date Helpers
  const handleSetSuggestedDueDate = () => {
    if (!startDate) return;
    const d = new Date(startDate);
    if (isNaN(d.getTime())) return;
    if (isDaily) {
      d.setDate(d.getDate() + 10);
    } else {
      d.setMonth(d.getMonth() + 1);
    }
    setDueDate(d.toISOString().split('T')[0]);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');

    const principalNum = parseFloat(grossPrincipal);
    if (isNaN(principalNum) || principalNum <= 0) {
      setError('Please enter a valid gross principal greater than zero.');
      return;
    }

    const rateNum = parseFloat(interestRatePercent);
    if (isNaN(rateNum) || rateNum < 0) {
      setError('Please enter a valid non-negative interest rate.');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        customerId: selectedCustomerId,
        startDate,
        dueDate: dueDate || undefined,
        principalAmount: principalNum,
        interestRatePercent: rateNum,
        upfrontInterestAmount: effectiveUpfrontInterest,
        renewalInterestAmount: isCustomRenewalInterest ? effectiveRenewalInterest : undefined,
        renewalCount: completedRenewals !== '' ? parseInt(completedRenewals, 10) : undefined,
        status,
        remarks,
      };

      const res = await api.put(`/loans/${loan._id}`, payload);
      if (res.data?.success) {
        setSuccessMsg(t('editLoan.updateSuccess', 'Loan updated successfully!'));
        setTimeout(() => {
          if (onSuccess) onSuccess(res.data.loan);
          onClose();
        }, 600);
      } else {
        setError(res.data?.message || 'Failed to update loan.');
      }
    } catch (err) {
      console.error('Update loan error:', err);
      setError(err.response?.data?.message || 'Error updating loan. Please check input values.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-200">
        {/* Modal Header */}
        <div className="bg-slate-900 text-white px-6 py-4 flex items-center justify-between">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-xl bg-blue-600/20 border border-blue-500/30 flex items-center justify-center text-blue-400">
              <Edit2 className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <h2 className="text-base sm:text-lg font-bold">
                  {isDaily
                    ? t('editLoan.modalTitleDaily', 'Edit Daily Finance Loan')
                    : t('editLoan.modalTitleMonthly', 'Edit Monthly Finance Loan')}
                </h2>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-blue-500/20 text-blue-300 border border-blue-500/30">
                  {loan.loanId}
                </span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-400/20 text-amber-300 border border-amber-400/30">
                  {t('editLoan.badge', 'EDIT LOAN')}
                </span>
              </div>
              <p className="text-xs text-slate-400">
                {t('editLoan.subtitle', 'Modify loan terms, dates, gross principal, interest rate, or upfront deductions.')}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4 max-h-[80vh] overflow-y-auto">
          {error && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-red-700 text-xs flex items-center space-x-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-red-500" />
              <span>{error}</span>
            </div>
          )}

          {successMsg && (
            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-700 text-xs flex items-center space-x-2">
              <CheckCircle className="w-4 h-4 shrink-0 text-emerald-500" />
              <span>{successMsg}</span>
            </div>
          )}

          {/* Section: Customer Selection */}
          <div className="space-y-1">
            <label className="block text-xs font-bold text-slate-700">
              {t('editLoan.borrower', 'Borrower / Customer')} *
            </label>
            <SearchableCustomerSelect
              customers={customers}
              value={selectedCustomerId}
              onChange={setSelectedCustomerId}
              placeholder="Search or select customer..."
              required
            />
          </div>

          {/* Section: Dates */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                {t('editLoan.disbursementDate', 'Disbursement Date')} *
              </label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
                required
              />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-bold text-slate-700">
                  {t('editLoan.dueDate', 'Due Date')}
                </label>
                <button
                  type="button"
                  onClick={handleSetSuggestedDueDate}
                  className="text-[10px] text-blue-600 hover:text-blue-800 font-bold underline cursor-pointer"
                >
                  {isDaily ? '+10 Days' : '+1 Month'}
                </button>
              </div>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>

          {/* Section: Principal & Rate */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                {t('editLoan.grossPrincipal', 'Gross Principal (₹)')} *
              </label>
              <input
                type="number"
                min="1"
                step="1"
                value={grossPrincipal}
                onChange={(e) => setGrossPrincipal(e.target.value)}
                placeholder="e.g. 50000"
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-bold font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                {isDaily
                  ? t('editLoan.interestRateDaily', 'Interest Rate (% per 10 Days)')
                  : t('editLoan.interestRateMonthly', 'Interest Rate (% per Month)')} *
              </label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={interestRatePercent}
                onChange={(e) => setInterestRatePercent(e.target.value)}
                placeholder="e.g. 2.0"
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-bold font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
                required
              />
            </div>
          </div>

          {/* Section: Upfront Interest & Net Disbursed Preview */}
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-700 flex items-center space-x-1.5">
                <DollarSign className="w-3.5 h-3.5 text-blue-600" />
                <span>{t('editLoan.upfrontInterest', 'Upfront Interest (₹)')}</span>
              </span>
              <label className="flex items-center space-x-1.5 text-xs text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isCustomUpfront}
                  onChange={(e) => {
                    setIsCustomUpfront(e.target.checked);
                    if (!e.target.checked) setUpfrontInterest(String(autoUpfrontInterest));
                  }}
                  className="rounded text-blue-600 focus:ring-blue-500"
                />
                <span className="text-[11px] font-medium">{t('editLoan.customUpfront', 'Custom Upfront')}</span>
              </label>
            </div>

            {isCustomUpfront ? (
              <input
                type="number"
                min="0"
                step="1"
                value={upfrontInterest}
                onChange={(e) => setUpfrontInterest(e.target.value)}
                placeholder="Enter custom upfront interest"
                className="w-full px-3 py-1.5 border border-slate-300 rounded-lg text-xs font-mono font-bold text-slate-900 bg-white"
              />
            ) : (
              <div className="text-xs font-mono font-bold text-slate-800">
                {formatINR(autoUpfrontInterest)} ({interestRatePercent || 0}%)
              </div>
            )}

            <div className="pt-2 border-t border-slate-200 flex items-center justify-between text-xs">
              <span className="text-slate-600 font-medium">{t('editLoan.netDisbursed', 'Net Disbursed Cash (₹)')}:</span>
              <span className="font-bold font-mono text-emerald-700 text-sm">
                {formatINR(effectiveNetDisbursed)}
              </span>
            </div>
          </div>

          {/* Section: Renewal Interest & Renewals Count */}
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-700 flex items-center space-x-1.5">
                <Clock className="w-3.5 h-3.5 text-indigo-600" />
                <span>
                  {isDaily
                    ? t('editLoan.renewalInterestPer10Days', 'Renewal Interest per 10 Days (₹)')
                    : t('editLoan.renewalInterestPerMonth', 'Renewal Interest per 1 Month (₹)')}
                </span>
              </span>
              <label className="flex items-center space-x-1.5 text-xs text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isCustomRenewalInterest}
                  onChange={(e) => {
                    setIsCustomRenewalInterest(e.target.checked);
                    if (!e.target.checked) setRenewalInterestAmount(String(autoRenewalInterest));
                  }}
                  className="rounded text-indigo-600 focus:ring-indigo-500"
                />
                <span className="text-[11px] font-medium">{t('editLoan.customRenewalInterest', 'Custom Renewal Interest')}</span>
              </label>
            </div>

            {isCustomRenewalInterest ? (
              <input
                type="number"
                min="0"
                step="1"
                value={renewalInterestAmount}
                onChange={(e) => setRenewalInterestAmount(e.target.value)}
                placeholder="Enter custom renewal interest"
                className="w-full px-3 py-1.5 border border-slate-300 rounded-lg text-xs font-mono font-bold text-slate-900 bg-white"
              />
            ) : (
              <div className="text-xs font-mono font-bold text-indigo-700">
                {formatINR(autoRenewalInterest)}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-200">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  {t('editLoan.completedRenewals', 'Completed Renewals Count')}
                </label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={completedRenewals}
                  onChange={(e) => setCompletedRenewals(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-mono text-slate-800 bg-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  {t('editLoan.status', 'Loan Status')}
                </label>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-bold text-slate-800 bg-white"
                >
                  <option value="ACTIVE">{t('editLoan.active', 'Active')}</option>
                  <option value="DUE_FOR_RENEWAL">{t('editLoan.dueForRenewal', 'Due for Renewal')}</option>
                  <option value="SETTLED">{t('editLoan.closed', 'Closed / Settled')}</option>
                </select>
              </div>
            </div>
          </div>

          {/* Section: Remarks */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              {t('editLoan.remarks', 'Remarks / Notes (Optional)')}
            </label>
            <textarea
              rows="2"
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder={t('editLoan.remarksPlaceholder', 'e.g. Terms amended as per agreement')}
              className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          {/* Modal Footer Actions */}
          <div className="pt-3 border-t border-slate-200 flex items-center justify-end space-x-3">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="px-4 py-2 border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-bold transition-colors cursor-pointer"
            >
              {t('editLoan.cancel', 'Cancel')}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-bold shadow-md shadow-blue-500/20 transition-all flex items-center space-x-1.5 cursor-pointer disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              <span>
                {saving
                  ? t('editLoan.saving', 'Saving...')
                  : t('editLoan.saveChangesBtn', 'Save Changes')}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
