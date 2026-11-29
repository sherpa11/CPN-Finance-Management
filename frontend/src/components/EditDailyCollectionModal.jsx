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
  Save,
  ShieldAlert,
} from 'lucide-react';
import { formatINR, formatDate } from '../utils/formatters';
import SearchableCustomerSelect from './SearchableCustomerSelect';
import { useLanguage } from '../context/LanguageContext';
import api from '../api';

export default function EditDailyCollectionModal({
  isOpen,
  onClose,
  account,
  customers = [],
  onSuccess,
}) {
  if (!isOpen || !account) return null;
  const { t, isTamil } = useLanguage();

  // Form Fields Initialized from account
  const [selectedCustomerId, setSelectedCustomerId] = useState(
    account.customerId?._id || account.customerId || ''
  );
  const [startDate, setStartDate] = useState(() => {
    if (!account.startDate) return new Date().toISOString().split('T')[0];
    const d = new Date(account.startDate);
    return isNaN(d.getTime()) ? new Date().toISOString().split('T')[0] : d.toISOString().split('T')[0];
  });
  const [expectedCompletionDate, setExpectedCompletionDate] = useState(() => {
    if (!account.expectedCompletionDate) return '';
    const d = new Date(account.expectedCompletionDate);
    return isNaN(d.getTime()) ? '' : d.toISOString().split('T')[0];
  });

  const grossRupees = account.grossPrincipalRupees !== undefined
    ? account.grossPrincipalRupees
    : ((account.grossPrincipalPaise || 0) / 100);
  const [grossPrincipal, setGrossPrincipal] = useState(String(grossRupees || ''));

  const upfrontRupees = account.upfrontInterestRupees !== undefined
    ? account.upfrontInterestRupees
    : ((account.upfrontInterestPaise || 0) / 100);
  const [upfrontInterest, setUpfrontInterest] = useState(String(upfrontRupees || ''));

  const instalmentRupees = account.dailyInstalmentRupees !== undefined
    ? account.dailyInstalmentRupees
    : ((account.dailyInstalmentPaise || 0) / 100);
  const [dailyInstalment, setDailyInstalment] = useState(String(instalmentRupees || ''));

  const [overduePenaltyRate, setOverduePenaltyRate] = useState(
    String(account.overduePenaltyRate ?? account.penaltyRatePercent ?? 10.0)
  );

  const [status, setStatus] = useState(account.status || 'ACTIVE');
  const [remarks, setRemarks] = useState(account.remarks || '');

  // UI state
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Live calculation of net disbursed cash
  const effectiveGross = Number(grossPrincipal || 0);
  const effectiveUpfront = Number(upfrontInterest || 0);
  const effectiveNetDisbursed = Math.max(0, effectiveGross - effectiveUpfront);

  // Quick helper to auto-compute expected completion date
  const handleSetSuggestedCompletionDate = (days = 100) => {
    if (!startDate) return;
    const d = new Date(startDate);
    if (isNaN(d.getTime())) return;
    d.setDate(d.getDate() + days);
    setExpectedCompletionDate(d.toISOString().split('T')[0]);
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

    setSaving(true);
    try {
      const payload = {
        customerId: selectedCustomerId,
        startDate,
        expectedCompletionDate: expectedCompletionDate || undefined,
        grossPrincipal: principalNum,
        upfrontInterest: upfrontInterest !== '' ? parseFloat(upfrontInterest) : undefined,
        dailyInstalment: dailyInstalment !== '' ? parseFloat(dailyInstalment) : undefined,
        overduePenaltyRate: overduePenaltyRate !== '' ? parseFloat(overduePenaltyRate) : undefined,
        status,
        remarks,
      };

      const res = await api.put(`/daily-collections/${account._id}`, payload);
      if (res.data?.success) {
        setSuccessMsg(t('editDailyCollection.updateSuccess', 'Daily collection account updated successfully!'));
        setTimeout(() => {
          if (onSuccess) onSuccess(res.data.account);
          onClose();
        }, 600);
      } else {
        setError(res.data?.message || 'Failed to update daily collection account.');
      }
    } catch (err) {
      console.error('Update daily collection error:', err);
      setError(err.response?.data?.message || 'Error updating daily collection account.');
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
            <div className="w-10 h-10 rounded-xl bg-emerald-600/20 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
              <Edit2 className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <h2 className="text-base sm:text-lg font-bold">
                  {t('editDailyCollection.modalTitle', 'Edit Daily Collection Account')}
                </h2>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                  {account.accountId}
                </span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-400/20 text-amber-300 border border-amber-400/30">
                  {t('editDailyCollection.badge', 'EDIT ACCOUNT')}
                </span>
              </div>
              <p className="text-xs text-slate-400">
                {t(
                  'editDailyCollection.subtitle',
                  'Modify daily collection terms, schedule dates, gross principal, or penalty rates.'
                )}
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

          {/* Customer Selection */}
          <div className="space-y-1">
            <label className="block text-xs font-bold text-slate-700">
              {t('editDailyCollection.borrower', 'Borrower / Customer')} *
            </label>
            <SearchableCustomerSelect
              customers={customers}
              value={selectedCustomerId}
              onChange={setSelectedCustomerId}
              placeholder="Search or select customer..."
              required
            />
          </div>

          {/* Dates */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                {t('editDailyCollection.startDate', 'Start Date')} *
              </label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                required
              />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-bold text-slate-700">
                  {t('editDailyCollection.expectedCompletionDate', 'Expected Completion Date')}
                </label>
                <div className="space-x-1">
                  <button
                    type="button"
                    onClick={() => handleSetSuggestedCompletionDate(100)}
                    className="text-[10px] text-emerald-600 hover:text-emerald-800 font-bold underline cursor-pointer"
                  >
                    +100D
                  </button>
                  <span className="text-[10px] text-slate-400">·</span>
                  <button
                    type="button"
                    onClick={() => handleSetSuggestedCompletionDate(70)}
                    className="text-[10px] text-emerald-600 hover:text-emerald-800 font-bold underline cursor-pointer"
                  >
                    +70D
                  </button>
                </div>
              </div>
              <input
                type="date"
                value={expectedCompletionDate}
                onChange={(e) => setExpectedCompletionDate(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
          </div>

          {/* Principal & Upfront */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                {t('editDailyCollection.grossPrincipal', 'Gross Principal (₹)')} *
              </label>
              <input
                type="number"
                min="1"
                step="1"
                value={grossPrincipal}
                onChange={(e) => setGrossPrincipal(e.target.value)}
                placeholder="e.g. 100000"
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-bold font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                {t('editDailyCollection.upfrontInterest', 'Upfront Interest (₹)')}
              </label>
              <input
                type="number"
                min="0"
                step="1"
                value={upfrontInterest}
                onChange={(e) => setUpfrontInterest(e.target.value)}
                placeholder="e.g. 10000"
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-bold font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
          </div>

          {/* Net Cash Disbursed Preview */}
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between text-xs">
            <span className="text-slate-600 font-medium">
              {t('editDailyCollection.netCashGiven', 'Net Cash Given to Customer')}:
            </span>
            <span className="font-bold font-mono text-emerald-700 text-sm">
              {formatINR(effectiveNetDisbursed)}
            </span>
          </div>

          {/* Daily Instalment & Penalty Rate */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                {t('editDailyCollection.dailyInstalment', 'Daily Instalment (₹)')}
              </label>
              <input
                type="number"
                min="1"
                step="1"
                value={dailyInstalment}
                onChange={(e) => setDailyInstalment(e.target.value)}
                placeholder="e.g. 1000"
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-bold font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
            <div>
              <div className="flex items-center space-x-1 mb-1">
                <label className="block text-xs font-bold text-slate-700">
                  {t('editDailyCollection.overduePenaltyRate', 'Overdue Penalty Rate (%)')}
                </label>
                <span title="Overdue penalty matches the interest rate for the entire principal" className="cursor-help">
                  <HelpCircle className="w-3.5 h-3.5 text-slate-400" />
                </span>
              </div>
              <input
                type="number"
                min="0"
                step="0.1"
                value={overduePenaltyRate}
                onChange={(e) => setOverduePenaltyRate(e.target.value)}
                placeholder="e.g. 10.0"
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-bold font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
          </div>

          {/* Status */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              {t('editDailyCollection.status', 'Account Status')}
            </label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-bold text-slate-800 bg-white"
            >
              <option value="ACTIVE">{t('editDailyCollection.active', 'Active')}</option>
              <option value="COMPLETED">{t('editDailyCollection.closed', 'Completed / Settled')}</option>
              <option value="DEFAULTED">{t('editDailyCollection.defaulted', 'Defaulted')}</option>
            </select>
          </div>

          {/* Remarks */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              {t('editDailyCollection.remarks', 'Remarks / Notes (Optional)')}
            </label>
            <textarea
              rows="2"
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder={t('editDailyCollection.remarksPlaceholder', 'e.g. Account terms updated')}
              className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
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
              {t('editDailyCollection.cancel', 'Cancel')}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold shadow-md shadow-emerald-500/20 transition-all flex items-center space-x-1.5 cursor-pointer disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              <span>
                {saving
                  ? t('editDailyCollection.saving', 'Saving...')
                  : t('editDailyCollection.saveChangesBtn', 'Save Changes')}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
