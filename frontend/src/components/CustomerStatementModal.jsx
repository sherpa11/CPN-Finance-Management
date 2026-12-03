import React, { useState, useEffect } from 'react';
import { X, FileText } from 'lucide-react';
import { formatINR, formatDate, formatDateTime } from '../utils/formatters';
import { useLanguage } from '../context/LanguageContext';
import PrintWhatsAppActions from './PrintWhatsAppActions';
import StandardizedStatementCard from './StandardizedStatementCard';
import { buildCustomerFinancialStatementWhatsAppText } from '../utils/whatsappShare';
import api from '../api';

export default function CustomerStatementModal({ customerId, onClose }) {
  const { t, isTamil } = useLanguage();
  const [statement, setStatement] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function fetchStatement() {
      try {
        const res = await api.get(`/customers/${customerId}/statement`);
        if (res.data.success) {
          setStatement(res.data.statement);
        }
      } catch (err) {
        console.error('Failed to load statement', err);
      } finally {
        setLoading(false);
      }
    }
    if (customerId) fetchStatement();
  }, [customerId]);

  const handlePrint = () => {
    window.print();
  };

  if (!customerId) return null;

  const buildPayload = () => {
    if (!statement) return null;
    const hasDC = (statement.loans || []).some(
      (l) => l.vattiType === 'DAILY_COLLECTION' || l.vattiType === 'MEATER'
    );
    const balanceDueInterest =
      statement.summary.interestToBePaidRupees ??
      statement.summary.totalOutstandingInterestRupees ??
      0;

    return {
      customerName: statement.customer?.name,
      customerMobile: statement.customer?.mobileNumber,
      customerCode: statement.customer?.customerId,
      financeTypeLabel: 'Customer Account Statement',
      statementDate: statement.generatedAt || new Date(),
      grossPrincipal: statement.summary.grossPrincipalRupees ?? statement.summary.totalLentRupees ?? 0,
      lastDuePaidDate: statement.summary.lastDuePaidDate || null,
      balanceDueInterest,
      outstandingPrincipal: statement.summary.outstandingPrincipalRupees ?? 0,
      outstandingInterest: balanceDueInterest,
      penaltyOutstanding: statement.summary.totalPenaltyOutstandingRupees ?? 0,
      isDailyCollection: hasDC || (statement.summary.totalPenaltyOutstandingRupees || 0) > 0,
      totalOutstanding: statement.summary.totalOutstandingRupees ?? 0,
    };
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-2 sm:p-4 overflow-y-auto printable-modal-backdrop">
      <div className="bg-white rounded-xl shadow-2xl max-w-4xl w-full border border-slate-200 overflow-hidden my-4 sm:my-6 max-h-[92vh] flex flex-col printable-modal-card">
        {/* Modal Header */}
        <div className="bg-slate-900 text-white px-4 py-3 sm:px-6 sm:py-4 flex items-center justify-between gap-2 no-print shrink-0">
          <div className="flex items-center space-x-2 min-w-0">
            <FileText className="w-5 h-5 text-amber-400 shrink-0" />
            <h2 className="font-bold text-sm sm:text-base truncate">{t('statement.title', 'Customer Account Statement')}</h2>
          </div>
          <div className="flex items-center space-x-2 shrink-0">
            <PrintWhatsAppActions
              onPrint={handlePrint}
              whatsAppText={() => {
                const payload = buildPayload();
                return payload ? buildCustomerFinancialStatementWhatsAppText(payload, isTamil) : '';
              }}
              disabled={!statement}
              printLabel={t('statement.printStatementBtn', 'Print Statement')}
            />
            <button
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {loading ? (
          <div className="p-12 text-center text-slate-500 text-sm">Loading statement details...</div>
        ) : !statement ? (
          <div className="p-12 text-center text-slate-500 text-sm">Statement not available.</div>
        ) : (
          <div className="p-4 sm:p-8 print:p-0 text-slate-800 text-xs overflow-y-auto space-y-6 printable-modal-body">
            {/* Standardized Customer Financial Statement Summary */}
            {(() => {
              const payload = buildPayload();
              return payload ? (
                <StandardizedStatementCard
                  {...payload}
                  extraMeta={
                    <span>
                      Principal Repaid: <strong>{formatINR(statement.summary.totalPrincipalPaidRupees)}</strong> · Interest Repaid: <strong>{formatINR(statement.summary.totalInterestPaidRupees)}</strong>
                    </span>
                  }
                />
              ) : null;
            })()}

            {/* Loans Taken */}
            <div className="mb-6">
              <h3 className="font-bold text-sm text-slate-900 mb-2">Loan Accounts</h3>
              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-left min-w-[640px]">
                  <thead className="bg-slate-100 text-slate-700 border-b border-slate-200">
                    <tr>
                      <th className="py-2 px-3">Loan ID</th>
                      <th className="py-2 px-3">Finance Type</th>
                      <th className="py-2 px-3">Start Date</th>
                      <th className="py-2 px-3">Due Date</th>
                      <th className="py-2 px-3">Rate</th>
                      <th className="py-2 px-3 text-right">Principal</th>
                      <th className="py-2 px-3 text-right">Interest to be Paid</th>
                      <th className="py-2 px-3 text-right">Total Outstanding</th>
                      <th className="py-2 px-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {statement.loans.map((loan) => (
                      <tr key={loan._id}>
                        <td className="py-2 px-3 font-mono font-semibold text-blue-700">{loan.loanId}</td>
                        <td className="py-2 px-3 font-medium">{loan.financeType || (loan.vattiType ? `${loan.vattiType} Finance` : '—')}</td>
                        <td className="py-2 px-3">{formatDate(loan.startDate)}</td>
                        <td className="py-2 px-3">{formatDate(loan.dueDate)}</td>
                        <td className="py-2 px-3 font-mono">{loan.interestRatePercent}%</td>
                        <td className="py-2 px-3 text-right font-mono font-medium">{formatINR(loan.principalPaise / 100)}</td>
                        <td className="py-2 px-3 text-right font-mono font-medium text-rose-600">
                          {formatINR(loan.interestToBePaidRupees !== undefined ? loan.interestToBePaidRupees : ((loan.interestToBePaidPaise || 0) / 100))}
                        </td>
                        <td className="py-2 px-3 text-right font-mono font-bold text-rose-700">
                          {formatINR(loan.totalOutstandingRupees !== undefined ? loan.totalOutstandingRupees : ((loan.totalOutstandingPaise || loan.outstandingPrincipalPaise || 0) / 100))}
                        </td>
                        <td className="py-2 px-3">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            loan.status === 'SETTLED' ? 'bg-blue-100 text-blue-800' : 'bg-emerald-100 text-emerald-800'
                          }`}>
                            {loan.status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Transactions History */}
            <div className="mb-6">
              <h3 className="font-bold text-sm text-slate-900 mb-2">Complete Ledger Transactions</h3>
              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-left min-w-[640px]">
                  <thead className="bg-slate-100 text-slate-700 border-b border-slate-200">
                    <tr>
                      <th className="py-2 px-2.5">Date</th>
                      <th className="py-2 px-2.5">Txn ID</th>
                      <th className="py-2 px-2.5">Type</th>
                      <th className="py-2 px-2.5 text-right">Principal Debit</th>
                      <th className="py-2 px-2.5 text-right">Principal Credit</th>
                      <th className="py-2 px-2.5 text-right">Interest Credit</th>
                      <th className="py-2 px-2.5 text-right">Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono">
                    {statement.transactions.map((t) => (
                      <tr key={t._id}>
                        <td className="py-2 px-2.5 font-sans">{formatDate(t.date)}</td>
                        <td className="py-2 px-2.5 text-slate-600">{t.transactionId}</td>
                        <td className="py-2 px-2.5 font-sans">
                          <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                            t.type === 'LEGACY_LOAN_OPENING'
                              ? 'bg-amber-100 text-amber-900 border border-amber-300'
                              : t.type === 'LOAN_DISBURSEMENT'
                              ? 'bg-blue-100 text-blue-800'
                              : t.type === 'COLLECTION'
                              ? 'bg-emerald-100 text-emerald-800'
                              : t.type === 'RENEWAL_INTEREST'
                              ? 'bg-indigo-100 text-indigo-800'
                              : 'bg-slate-100 text-slate-800'
                          }`}>
                            {t.type === 'LEGACY_LOAN_OPENING' ? 'Existing Loan / Opening' : t.type}
                          </span>
                        </td>
                        <td className="py-2 px-2.5 text-right font-medium text-slate-900">
                          {t.principalDebitPaise > 0 ? formatINR(t.principalDebitPaise / 100) : '—'}
                        </td>
                        <td className="py-2 px-2.5 text-right text-emerald-700 font-medium">
                          {t.principalCreditPaise > 0 ? formatINR(t.principalCreditPaise / 100) : '—'}
                        </td>
                        <td className="py-2 px-2.5 text-right text-emerald-700 font-medium">
                          {t.interestCreditPaise > 0 ? formatINR(t.interestCreditPaise / 100) : '—'}
                        </td>
                        <td className="py-2 px-2.5 text-right font-bold text-slate-950">
                          {formatINR(t.balanceTotalPaise / 100)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Footer */}
            <div className="pt-6 border-t border-slate-300 text-center text-[10px] text-slate-400">
              Statement generated as of {formatDateTime(new Date())} • CPN Raja Finance Management System
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
