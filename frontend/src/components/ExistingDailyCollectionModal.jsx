import React, { useState, useEffect } from 'react';
import {
  X,
  Calendar,
  AlertTriangle,
  CheckCircle,
  HelpCircle,
  Clock,
  Layers,
  Info,
  DollarSign,
  ArrowRight,
  ShieldAlert,
  Plus,
  Trash2,
} from 'lucide-react';
import { formatINR, formatDate } from '../utils/formatters';
import SearchableCustomerSelect from './SearchableCustomerSelect';
import { useLanguage } from '../context/LanguageContext';
import api from '../api';

export default function ExistingDailyCollectionModal({
  isOpen,
  onClose,
  customers = [],
  onSuccess,
}) {
  if (!isOpen) return null;
  const { t, isTamil } = useLanguage();

  // 1. Borrower
  const [selectedCustomerId, setSelectedCustomerId] = useState('');

  // 2. Scheme & Duration
  const [scheme, setScheme] = useState('UPFRONT_DEDUCTION'); // 'UPFRONT_DEDUCTION' (Scheme A) or 'EXTENDED_DAYS' (Scheme B)
  const [totalDurationDays, setTotalDurationDays] = useState(100); // 70 or 100

  // 3. Original Loan Info
  const [originalLoanDate, setOriginalLoanDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 60); // Default to 60 days ago
    return d.toISOString().split('T')[0];
  });
  const [grossPrincipal, setGrossPrincipal] = useState('');
  const [interestRatePercent, setInterestRatePercent] = useState('10.0');

  const [isCustomUpfront, setIsCustomUpfront] = useState(false);
  const [customUpfrontInterest, setCustomUpfrontInterest] = useState('');

  const [isCustomNetGiven, setIsCustomNetGiven] = useState(false);
  const [customNetGiven, setCustomNetGiven] = useState('');

  const [isCustomDailyInstalment, setIsCustomDailyInstalment] = useState(false);
  const [customDailyInstalment, setCustomDailyInstalment] = useState('');

  const [additionalInterestDays, setAdditionalInterestDays] = useState('10');
  const [overduePenaltyRate, setOverduePenaltyRate] = useState('10.0');

  const [paymentMethod, setPaymentMethod] = useState('CASH');

  // 4. Historical Repayment Mode: Option A (Opening Balance) vs Option B (Detailed Payments)
  const [importMode, setImportMode] = useState('OPENING_BALANCE');

  // Option A State
  const [paidInstalments, setPaidInstalments] = useState('0');
  const [isCustomTotalCollected, setIsCustomTotalCollected] = useState(false);
  const [customTotalCollected, setCustomTotalCollected] = useState('');
  const [lastPaidDate, setLastPaidDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    return d.toISOString().split('T')[0];
  });
  const [penaltiesPaid, setPenaltiesPaid] = useState('0');

  // Option B State
  const [historicalPayments, setHistoricalPayments] = useState([]);
  const [batchCount, setBatchCount] = useState('10');
  const [batchStartDate, setBatchStartDate] = useState('');

  // 5. Reference & Remarks
  const [historicalReference, setHistoricalReference] = useState('');
  const [remarks, setRemarks] = useState('');

  // UI Flow & Error State
  const [isConfirmationOpen, setIsConfirmationOpen] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Sync batch start date with original loan date
  useEffect(() => {
    if (originalLoanDate && !batchStartDate) {
      setBatchStartDate(originalLoanDate);
    }
  }, [originalLoanDate, batchStartDate]);

  // Calculations
  const autoUpfrontInterest = grossPrincipal && interestRatePercent
    ? Math.round((Number(grossPrincipal) * Number(interestRatePercent)) / 100)
    : 0;

  const effectiveUpfrontInterest = scheme === 'UPFRONT_DEDUCTION'
    ? (isCustomUpfront && customUpfrontInterest !== '' ? Number(customUpfrontInterest) : autoUpfrontInterest)
    : 0;

  const autoNetGiven = grossPrincipal
    ? Math.max(0, Number(grossPrincipal) - effectiveUpfrontInterest)
    : 0;

  const effectiveNetGiven = isCustomNetGiven && customNetGiven !== ''
    ? Number(customNetGiven)
    : autoNetGiven;

  const autoDailyInstalment = grossPrincipal && totalDurationDays
    ? Math.round(Number(grossPrincipal) / Number(totalDurationDays))
    : 0;

  const effectiveDailyInstalment = isCustomDailyInstalment && customDailyInstalment !== ''
    ? Number(customDailyInstalment)
    : autoDailyInstalment;

  // Option A Collections Calculation
  const autoTotalCollected = Number(paidInstalments || 0) * effectiveDailyInstalment;
  const effectiveOptionACollected = isCustomTotalCollected && customTotalCollected !== ''
    ? Number(customTotalCollected)
    : autoTotalCollected;

  // Option B Collections Calculation
  const detailedTotalCollected = historicalPayments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
  const detailedPaidCount = historicalPayments.length;

  const totalEffectiveCollected = importMode === 'OPENING_BALANCE'
    ? effectiveOptionACollected
    : detailedTotalCollected;

  const effectiveDaysCompleted = importMode === 'OPENING_BALANCE'
    ? Number(paidInstalments || 0)
    : detailedPaidCount;

  const remainingInstalments = Math.max(0, totalDurationDays - effectiveDaysCompleted);
  const remainingPrincipal = Math.max(0, Number(grossPrincipal || 0) - totalEffectiveCollected);

  // Option B Helper: Quick Auto-Fill
  const handleAutoFillBatch = () => {
    const count = parseInt(batchCount, 10);
    if (isNaN(count) || count <= 0) return;
    if (count > totalDurationDays) {
      setError(`Cannot auto-fill more than ${totalDurationDays} instalments.`);
      return;
    }
    const start = new Date(batchStartDate || originalLoanDate);
    const newItems = [];
    for (let i = 1; i <= count; i++) {
      const pDate = new Date(start);
      pDate.setDate(pDate.getDate() + (i - 1));
      newItems.push({
        dayNumber: i,
        paymentDate: pDate.toISOString().split('T')[0],
        amount: String(effectiveDailyInstalment),
        paymentMethod: 'CASH',
        remarks: `Day ${i} historical collection`,
      });
    }
    setHistoricalPayments(newItems);
  };

  const handleAddPaymentRow = () => {
    const nextDay = historicalPayments.length + 1;
    if (nextDay > totalDurationDays) {
      setError(`Cannot add more than ${totalDurationDays} days.`);
      return;
    }
    const d = new Date();
    setHistoricalPayments([
      ...historicalPayments,
      {
        dayNumber: nextDay,
        paymentDate: d.toISOString().split('T')[0],
        amount: String(effectiveDailyInstalment),
        paymentMethod: 'CASH',
        remarks: `Day ${nextDay} historical collection`,
      },
    ]);
  };

  const handleRemovePaymentRow = (idx) => {
    const updated = historicalPayments.filter((_, i) => i !== idx);
    setHistoricalPayments(updated);
  };

  const handleUpdatePaymentRow = (idx, field, val) => {
    const updated = [...historicalPayments];
    updated[idx][field] = val;
    setHistoricalPayments(updated);
  };

  // Form Validation before confirmation
  const handleProceedToReview = (e) => {
    e.preventDefault();
    setError('');

    if (!selectedCustomerId) {
      setError('Please select a borrower.');
      return;
    }
    if (!grossPrincipal || Number(grossPrincipal) <= 0) {
      setError('Gross principal must be greater than zero.');
      return;
    }
    if (!originalLoanDate) {
      setError('Original loan date is required.');
      return;
    }
    if (effectiveDaysCompleted > totalDurationDays) {
      setError(`Paid instalments (${effectiveDaysCompleted}) cannot exceed total duration (${totalDurationDays} days).`);
      return;
    }
    if (totalEffectiveCollected > Number(grossPrincipal)) {
      setError(`Total collections (₹${formatINR(totalEffectiveCollected)}) cannot exceed gross principal (₹${formatINR(Number(grossPrincipal))}).`);
      return;
    }
    if (effectiveDaysCompleted > 0 && !lastPaidDate && importMode === 'OPENING_BALANCE') {
      setError('Last paid date is required when instalments have been paid.');
      return;
    }

    setIsConfirmationOpen(true);
  };

  // Submit to Backend API
  const handleConfirmSubmit = async () => {
    setSubmitting(true);
    setError('');

    try {
      const payload = {
        customerId: selectedCustomerId,
        originalLoanDate,
        grossPrincipal: Number(grossPrincipal),
        scheme,
        totalDurationDays: Number(totalDurationDays),
        interestRatePercent: Number(interestRatePercent || 10),
        upfrontInterestRupees: effectiveUpfrontInterest,
        dailyInstalmentRupees: effectiveDailyInstalment,
        additionalInterestDays: scheme === 'EXTENDED_DAYS' ? Number(additionalInterestDays || 10) : 0,
        overduePenaltyRate: Number(overduePenaltyRate || 10),
        paymentMethod,
        importType: importMode,
        paidInstalments: effectiveDaysCompleted,
        totalCollectedRupees: totalEffectiveCollected,
        lastPaidDate: lastPaidDate || originalLoanDate,
        penaltiesPaidRupees: Number(penaltiesPaid || 0),
        historicalPayments: importMode === 'DETAILED_PAYMENTS'
          ? historicalPayments.map((p) => ({
              dayNumber: p.dayNumber,
              paymentDate: p.paymentDate,
              amountRupees: Number(p.amount),
              paymentMethod: p.paymentMethod || 'CASH',
              remarks: p.remarks || '',
            }))
          : [],
        historicalReference: historicalReference.trim(),
        remarks: remarks.trim(),
      };

      const res = await api.post('/daily-collections/legacy', payload);

      if (res.data && res.data.success) {
        if (onSuccess) {
          onSuccess(res.data.account, res.data.loan);
        }
        onClose();
      } else {
        setError(res.data?.message || 'Failed to import legacy Daily Collection account.');
        setIsConfirmationOpen(false);
      }
    } catch (err) {
      console.error('Legacy Daily Collection creation error:', err);
      setError(err.response?.data?.message || err.message || 'Error importing legacy Daily Collection.');
      setIsConfirmationOpen(false);
    } finally {
      setSubmitting(false);
    }
  };

  const selectedCustomerObj = customers.find((c) => (c._id || c.id) === selectedCustomerId);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto animate-fade-in">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-3xl my-6 overflow-hidden">
        {/* Modal Header */}
        <div className="bg-slate-900 px-5 py-4 text-white flex items-center justify-between">
          <div className="flex items-center space-x-2.5">
            <div className="p-2 rounded-lg bg-emerald-500/20 text-emerald-400">
              <Layers className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold flex items-center space-x-2">
                <span>{isTamil ? '+ பழைய தினசரி வசூல் கடன் பதிவு' : '+ Add Existing Daily Collection Account'}</span>
                <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-400/30">
                  {t('existingLoan.badge', 'LEGACY ENTRY')}
                </span>
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                {isTamil
                  ? 'கடந்த கால தவணை வசூல்களைப் பதிவு செய்து புதிய அமைப்பிற்கு மாற்றுதல் (இன்றைய இருப்பில் சேராது).'
                  : "Import an existing historical Daily Collection account with past collections without affecting today's physical Cash in Hand."}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Informational Callout */}
        <div className="bg-amber-50 border-b border-amber-200/80 px-5 py-3 flex items-start space-x-3 text-amber-900">
          <Info className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div className="text-xs">
            <span className="font-bold">{isTamil ? 'ஆரம்ப இருப்பு மாற்றம்:' : 'Opening Balance Migration:'}</span>{' '}
            {isTamil
              ? 'கடந்த கால தவணை வசூல்கள் மற்றும் அசல் விவரங்கள் தகவல் பதிவிற்காக மட்டுமே. இவை இன்றைய ரொக்க இருப்பில் (Cash in Hand) சேர்க்கப்படவோ அல்லது கழிக்கப்படவோ மாட்டாது. எதிர்கால வசூல்கள் வழக்கம் போல் பதியப்படும்.'
              : "Historical disbursement and past collected instalments are informational records. They will never be deducted from or added to today's physical Cash in Hand. Future daily collections will be recorded normally."}
          </div>
        </div>

        {error && (
          <div className="m-5 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start space-x-2">
            <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
            <div>
              <span className="font-bold">Error:</span> {error}
            </div>
          </div>
        )}

        {/* Form Body */}
        <form onSubmit={handleProceedToReview} className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
          {/* 1. Borrower Search */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              Select Borrower / வாடிக்கையாளர் *
            </label>
            <SearchableCustomerSelect
              required
              value={selectedCustomerId}
              customers={customers}
              onChange={(id) => setSelectedCustomerId(id)}
              placeholder="Search borrower by name or mobile number..."
            />
          </div>

          {/* 2. Scheme & Duration Selection */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                Collection Scheme / வசூல் முறை *
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setScheme('UPFRONT_DEDUCTION')}
                  className={`py-2 px-3 rounded-lg text-xs font-bold border transition-all cursor-pointer text-center ${
                    scheme === 'UPFRONT_DEDUCTION'
                      ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                  }`}
                >
                  <p className="leading-tight">Scheme A</p>
                  <p className="text-[10px] font-normal opacity-90">Upfront Deduction</p>
                </button>
                <button
                  type="button"
                  onClick={() => setScheme('EXTENDED_DAYS')}
                  className={`py-2 px-3 rounded-lg text-xs font-bold border transition-all cursor-pointer text-center ${
                    scheme === 'EXTENDED_DAYS'
                      ? 'bg-purple-600 text-white border-purple-600 shadow-xs'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                  }`}
                >
                  <p className="leading-tight">Scheme B</p>
                  <p className="text-[10px] font-normal opacity-90">Extended Days</p>
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                Total Repayment Duration / கால அளவு *
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setTotalDurationDays(100)}
                  className={`py-2 px-3 rounded-lg text-xs font-bold border transition-all cursor-pointer text-center ${
                    totalDurationDays === 100
                      ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                  }`}
                >
                  <p className="leading-tight">100 Days</p>
                  <p className="text-[10px] font-normal opacity-90">100 சம தவணைகள்</p>
                </button>
                <button
                  type="button"
                  onClick={() => setTotalDurationDays(70)}
                  className={`py-2 px-3 rounded-lg text-xs font-bold border transition-all cursor-pointer text-center ${
                    totalDurationDays === 70
                      ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                  }`}
                >
                  <p className="leading-tight">70 Days</p>
                  <p className="text-[10px] font-normal opacity-90">70 சம தவணைகள்</p>
                </button>
              </div>
            </div>
          </div>

          {/* 3. Original Loan Date & Gross Principal */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Original Loan Date / அசல் வழங்கிய தேதி *
              </label>
              <input
                type="date"
                required
                value={originalLoanDate}
                onChange={(e) => setOriginalLoanDate(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-mono font-bold bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Original Gross Principal (₹) / ஆரம்ப அசல் *
              </label>
              <div className="relative">
                <span className="absolute left-3 top-2 text-slate-400 font-bold text-xs">₹</span>
                <input
                  type="number"
                  min="1"
                  step="any"
                  required
                  placeholder="e.g. 100000"
                  value={grossPrincipal}
                  onChange={(e) => setGrossPrincipal(e.target.value)}
                  className="w-full pl-7 pr-3 py-2 border border-slate-300 rounded-lg text-xs font-mono font-bold bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
                />
              </div>
            </div>
          </div>

          {/* 4. Upfront Interest & Net Given Details */}
          {scheme === 'UPFRONT_DEDUCTION' && (
            <div className="p-3.5 bg-emerald-50/50 border border-emerald-200 rounded-xl space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-bold text-emerald-900">Upfront Interest & Net Given (Scheme A)</span>
                <div className="flex items-center space-x-3 text-[11px]">
                  <label className="flex items-center space-x-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isCustomUpfront}
                      onChange={(e) => setIsCustomUpfront(e.target.checked)}
                      className="rounded text-emerald-600 focus:ring-emerald-500 w-3.5 h-3.5"
                    />
                    <span className="text-slate-600">Custom Upfront</span>
                  </label>
                  <label className="flex items-center space-x-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isCustomNetGiven}
                      onChange={(e) => setIsCustomNetGiven(e.target.checked)}
                      className="rounded text-emerald-600 focus:ring-emerald-500 w-3.5 h-3.5"
                    />
                    <span className="text-slate-600">Custom Net</span>
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Upfront Rate (%)
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    value={interestRatePercent}
                    onChange={(e) => setInterestRatePercent(e.target.value)}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg text-xs font-mono font-bold bg-white"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Upfront Interest (₹)
                  </label>
                  {isCustomUpfront ? (
                    <input
                      type="number"
                      value={customUpfrontInterest}
                      onChange={(e) => setCustomUpfrontInterest(e.target.value)}
                      placeholder={String(autoUpfrontInterest)}
                      className="w-full px-3 py-1.5 border border-emerald-400 rounded-lg text-xs font-mono font-bold bg-white"
                    />
                  ) : (
                    <p className="px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-mono font-bold text-slate-800">
                      ₹{formatINR(effectiveUpfrontInterest)}
                    </p>
                  )}
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Net Cash Given (₹)
                  </label>
                  {isCustomNetGiven ? (
                    <input
                      type="number"
                      value={customNetGiven}
                      onChange={(e) => setCustomNetGiven(e.target.value)}
                      placeholder={String(autoNetGiven)}
                      className="w-full px-3 py-1.5 border border-emerald-400 rounded-lg text-xs font-mono font-bold bg-white"
                    />
                  ) : (
                    <p className="px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-mono font-bold text-emerald-700">
                      ₹{formatINR(effectiveNetGiven)}
                    </p>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* 5. Daily Instalment & Overdue Penalty */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-bold text-slate-700">
                  Daily Instalment (₹/day) *
                </label>
                <button
                  type="button"
                  onClick={() => setIsCustomDailyInstalment(!isCustomDailyInstalment)}
                  className="text-[10px] text-blue-600 hover:underline cursor-pointer"
                >
                  {isCustomDailyInstalment ? 'Auto' : 'Custom'}
                </button>
              </div>
              {isCustomDailyInstalment ? (
                <input
                  type="number"
                  min="1"
                  step="any"
                  value={customDailyInstalment}
                  onChange={(e) => setCustomDailyInstalment(e.target.value)}
                  placeholder={String(autoDailyInstalment)}
                  className="w-full px-3 py-2 border border-blue-400 bg-blue-50/20 rounded-lg text-xs font-mono font-bold"
                />
              ) : (
                <div className="px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-xs font-mono font-bold text-slate-800 flex justify-between">
                  <span>Calculated:</span>
                  <span className="text-emerald-700 font-black">₹{formatINR(effectiveDailyInstalment)} / day</span>
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Overdue Penalty Rate (%/day on Gross) *
              </label>
              <div className="relative">
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  required
                  value={overduePenaltyRate}
                  onChange={(e) => setOverduePenaltyRate(e.target.value)}
                  placeholder="e.g. 10.0"
                  className="w-full pr-8 pl-3 py-2 border border-slate-300 rounded-lg text-xs font-mono font-bold bg-white"
                />
                <span className="absolute right-3 top-2 text-slate-400 font-bold text-xs">%</span>
              </div>
              <p className="text-[10px] text-slate-400 mt-0.5">
                Interest ÷ {totalDurationDays} days (₹{formatINR(Number(grossPrincipal || 0) * (Number(overduePenaltyRate || 10) / 100) / totalDurationDays)}/day overdue)
              </p>
            </div>
          </div>

          {/* 6. Historical Repayment Information Mode */}
          <div className="border border-slate-200 rounded-xl overflow-hidden">
            <div className="bg-slate-100 p-3 border-b border-slate-200 flex items-center justify-between">
              <span className="text-xs font-bold text-slate-800 flex items-center space-x-1.5">
                <Clock className="w-4 h-4 text-slate-600" />
                <span>Historical Collections Entry / முந்தைய வசூல் விவரம்</span>
              </span>
              <div className="flex bg-white p-0.5 rounded-lg border border-slate-200 text-xs">
                <button
                  type="button"
                  onClick={() => setImportMode('OPENING_BALANCE')}
                  className={`px-3 py-1 rounded-md text-[11px] font-bold cursor-pointer transition-all ${
                    importMode === 'OPENING_BALANCE'
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Option A: Opening Balance
                </button>
                <button
                  type="button"
                  onClick={() => setImportMode('DETAILED_PAYMENTS')}
                  className={`px-3 py-1 rounded-md text-[11px] font-bold cursor-pointer transition-all ${
                    importMode === 'DETAILED_PAYMENTS'
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Option B: Detailed Payments
                </button>
              </div>
            </div>

            <div className="p-4 bg-white space-y-4">
              {importMode === 'OPENING_BALANCE' ? (
                /* Option A: Quick Summary */
                <div className="space-y-3.5">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Instalments Already Paid (Days) *
                      </label>
                      <input
                        type="number"
                        min="0"
                        max={totalDurationDays}
                        step="1"
                        required
                        value={paidInstalments}
                        onChange={(e) => setPaidInstalments(e.target.value)}
                        className="w-full px-3 py-1.5 border border-slate-300 rounded-lg text-xs font-mono font-bold"
                      />
                      <p className="text-[10px] text-slate-400 mt-0.5">
                        Remaining: <strong className="text-slate-700">{remainingInstalments} Days</strong>
                      </p>
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[11px] font-bold text-slate-700">
                          Total Collected (₹) *
                        </label>
                        <button
                          type="button"
                          onClick={() => setIsCustomTotalCollected(!isCustomTotalCollected)}
                          className="text-[9px] text-blue-600 hover:underline cursor-pointer"
                        >
                          {isCustomTotalCollected ? 'Auto' : 'Override'}
                        </button>
                      </div>
                      {isCustomTotalCollected ? (
                        <input
                          type="number"
                          value={customTotalCollected}
                          onChange={(e) => setCustomTotalCollected(e.target.value)}
                          placeholder={String(autoTotalCollected)}
                          className="w-full px-3 py-1.5 border border-amber-400 bg-amber-50/20 rounded-lg text-xs font-mono font-bold"
                        />
                      ) : (
                        <p className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-mono font-bold text-emerald-700">
                          ₹{formatINR(effectiveOptionACollected)}
                        </p>
                      )}
                      <p className="text-[10px] text-slate-400 mt-0.5">
                        Remaining: <strong className="text-rose-600">₹{formatINR(remainingPrincipal)}</strong>
                      </p>
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Last Paid Date / கடைசி வசூல் தேதி *
                      </label>
                      <input
                        type="date"
                        required={Number(paidInstalments) > 0}
                        value={lastPaidDate}
                        onChange={(e) => setLastPaidDate(e.target.value)}
                        className="w-full px-3 py-1.5 border border-slate-300 rounded-lg text-xs font-mono font-bold bg-white"
                      />
                      <p className="text-[10px] text-slate-400 mt-0.5">Date up to which payments were made</p>
                    </div>
                  </div>
                </div>
              ) : (
                /* Option B: Detailed Payments Table */
                <div className="space-y-3">
                  {/* Quick Auto-Fill Toolbar */}
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center space-x-2">
                      <span className="font-bold text-slate-700">Quick Generator:</span>
                      <input
                        type="number"
                        min="1"
                        max={totalDurationDays}
                        value={batchCount}
                        onChange={(e) => setBatchCount(e.target.value)}
                        placeholder="Days"
                        className="w-16 px-2 py-1 border border-slate-300 rounded text-xs font-mono font-bold"
                      />
                      <span className="text-slate-500">days from</span>
                      <input
                        type="date"
                        value={batchStartDate}
                        onChange={(e) => setBatchStartDate(e.target.value)}
                        className="px-2 py-1 border border-slate-300 rounded text-xs font-mono font-bold"
                      />
                      <button
                        type="button"
                        onClick={handleAutoFillBatch}
                        className="px-3 py-1 bg-blue-600 hover:bg-blue-500 text-white rounded font-bold text-xs cursor-pointer shadow-xs"
                      >
                        Generate Days
                      </button>
                    </div>

                    <div className="flex items-center space-x-2 font-mono text-xs">
                      <span>Recorded: <strong className="text-emerald-700">{detailedPaidCount} Days</strong></span>
                      <span>•</span>
                      <span>Total: <strong className="text-emerald-700">₹{formatINR(detailedTotalCollected)}</strong></span>
                    </div>
                  </div>

                  {/* Payment Rows List */}
                  {historicalPayments.length === 0 ? (
                    <div className="p-6 text-center text-slate-400 text-xs border border-dashed border-slate-200 rounded-lg">
                      No individual payments entered. Use Quick Generator above or click "Add Instalment" below.
                    </div>
                  ) : (
                    <div className="max-h-48 overflow-y-auto border border-slate-200 rounded-lg">
                      <table className="w-full text-[11px] text-left">
                        <thead className="bg-slate-50 text-slate-500 border-b border-slate-200 sticky top-0">
                          <tr>
                            <th className="py-1.5 px-2 font-mono">Day</th>
                            <th className="py-1.5 px-2">Payment Date</th>
                            <th className="py-1.5 px-2">Amount (₹)</th>
                            <th className="py-1.5 px-2">Method</th>
                            <th className="py-1.5 px-2">Notes</th>
                            <th className="py-1.5 px-2 text-center">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 font-mono">
                          {historicalPayments.map((p, idx) => (
                            <tr key={idx} className="hover:bg-slate-50">
                              <td className="py-1 px-2 font-bold text-blue-700">D{p.dayNumber}</td>
                              <td className="py-1 px-2">
                                <input
                                  type="date"
                                  value={p.paymentDate}
                                  onChange={(e) => handleUpdatePaymentRow(idx, 'paymentDate', e.target.value)}
                                  className="border border-slate-200 px-1 py-0.5 rounded text-xs font-mono"
                                />
                              </td>
                              <td className="py-1 px-2">
                                <input
                                  type="number"
                                  value={p.amount}
                                  onChange={(e) => handleUpdatePaymentRow(idx, 'amount', e.target.value)}
                                  className="border border-slate-200 px-1 py-0.5 rounded text-xs font-mono w-20"
                                />
                              </td>
                              <td className="py-1 px-2">
                                <select
                                  value={p.paymentMethod}
                                  onChange={(e) => handleUpdatePaymentRow(idx, 'paymentMethod', e.target.value)}
                                  className="border border-slate-200 px-1 py-0.5 rounded text-xs"
                                >
                                  <option value="CASH">CASH</option>
                                  <option value="UPI">UPI</option>
                                  <option value="BANK_TRANSFER">BANK</option>
                                </select>
                              </td>
                              <td className="py-1 px-2 font-sans">
                                <input
                                  type="text"
                                  value={p.remarks}
                                  onChange={(e) => handleUpdatePaymentRow(idx, 'remarks', e.target.value)}
                                  placeholder="Notes"
                                  className="border border-slate-200 px-1 py-0.5 rounded text-xs w-full"
                                />
                              </td>
                              <td className="py-1 px-2 text-center">
                                <button
                                  type="button"
                                  onClick={() => handleRemovePaymentRow(idx)}
                                  className="text-rose-500 hover:text-rose-700 p-1"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={handleAddPaymentRow}
                    className="px-3 py-1.5 border border-dashed border-slate-300 hover:bg-slate-50 text-slate-700 rounded-lg text-xs font-bold flex items-center space-x-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Single Instalment</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* 7. Reference & Remarks */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Historical Book / Ledger Ref (Optional)
              </label>
              <input
                type="text"
                placeholder="e.g. Daily Collection Diary 2, Page 40"
                value={historicalReference}
                onChange={(e) => setHistoricalReference(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs bg-white"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Remarks / Notes (Optional)
              </label>
              <input
                type="text"
                placeholder="e.g. Existing customer migrating to portal"
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs bg-white"
              />
            </div>
          </div>

          {/* Modal Actions */}
          <div className="pt-3 border-t border-slate-200 flex items-center justify-end space-x-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 border border-slate-300 rounded-lg text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-bold shadow-sm flex items-center space-x-1.5 cursor-pointer"
            >
              <span>Review Existing Account</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </form>

        {/* Confirmation Summary Modal */}
        {isConfirmationOpen && (
          <div className="fixed inset-0 z-60 flex items-center justify-center p-3 sm:p-4 bg-slate-900/70 backdrop-blur-xs animate-fade-in">
            <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden animate-scale-up">
              <div className="bg-slate-900 px-5 py-4 text-white flex items-center justify-between">
                <div className="flex items-center space-x-2">
                  <ShieldAlert className="w-5 h-5 text-amber-400" />
                  <h3 className="text-sm font-bold">Confirm Existing Daily Collection Migration</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setIsConfirmationOpen(false)}
                  className="text-slate-400 hover:text-white"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-5 space-y-4">
                {/* Warning Banner */}
                <div className="p-3.5 bg-amber-50 rounded-xl border border-amber-300 text-amber-950 text-xs flex items-start space-x-2.5">
                  <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-black text-[13px] text-amber-900 uppercase tracking-wide">
                      Historical Account Warning
                    </p>
                    <p className="mt-1 font-semibold leading-relaxed">
                      "This is a historical existing Daily Collection account. No past collection or disbursement transaction will be added to today's physical Cash in Hand (இருப்பு)."
                    </p>
                  </div>
                </div>

                {/* Summary Table */}
                <div className="bg-slate-50 rounded-xl border border-slate-200 p-4 space-y-2 text-xs">
                  <div className="flex justify-between py-1 border-b border-slate-200/80">
                    <span className="text-slate-500 font-medium">Borrower:</span>
                    <span className="font-bold text-slate-900">{selectedCustomerObj?.name || 'Selected Customer'}</span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-200/80">
                    <span className="text-slate-500 font-medium">Scheme & Duration:</span>
                    <span className="font-bold text-emerald-700">
                      {scheme === 'UPFRONT_DEDUCTION' ? 'Scheme A (Upfront)' : 'Scheme B (Extended)'} • {totalDurationDays} Days
                    </span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-200/80">
                    <span className="text-slate-500 font-medium">Gross Principal:</span>
                    <span className="font-bold font-mono text-slate-900">₹{formatINR(Number(grossPrincipal))}</span>
                  </div>
                  {scheme === 'UPFRONT_DEDUCTION' && (
                    <div className="flex justify-between py-1 border-b border-slate-200/80">
                      <span className="text-slate-500 font-medium">Upfront Interest Retained:</span>
                      <span className="font-bold font-mono text-purple-700">₹{formatINR(effectiveUpfrontInterest)}</span>
                    </div>
                  )}
                  <div className="flex justify-between py-1 border-b border-slate-200/80">
                    <span className="text-slate-500 font-medium">Daily Instalment:</span>
                    <span className="font-bold font-mono text-slate-900">₹{formatINR(effectiveDailyInstalment)} / day</span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-200/80">
                    <span className="text-slate-500 font-medium">Instalments Already Paid:</span>
                    <span className="font-black font-mono text-emerald-700">
                      {effectiveDaysCompleted} / {totalDurationDays} Days (₹{formatINR(totalEffectiveCollected)})
                    </span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-200/80">
                    <span className="text-slate-500 font-medium">Remaining Principal to Collect:</span>
                    <span className="font-black font-mono text-rose-700">
                      ₹{formatINR(remainingPrincipal)} ({remainingInstalments} Days Left)
                    </span>
                  </div>
                  <div className="flex justify-between py-1">
                    <span className="text-slate-500 font-medium">Configured Overdue Penalty:</span>
                    <span className="font-bold font-mono text-slate-900">{overduePenaltyRate}% per overdue day</span>
                  </div>
                </div>

                {error && (
                  <p className="text-xs text-rose-600 font-semibold">{error}</p>
                )}

                {/* Confirm Buttons */}
                <div className="pt-2 flex items-center justify-end space-x-3">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => setIsConfirmationOpen(false)}
                    className="px-4 py-2 border border-slate-300 rounded-lg text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    Back to Edit
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleConfirmSubmit}
                    className="px-5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-bold shadow-sm flex items-center space-x-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {submitting ? (
                      <span>Saving Legacy Account...</span>
                    ) : (
                      <>
                        <CheckCircle className="w-4 h-4" />
                        <span>Confirm & Save Existing Account</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
