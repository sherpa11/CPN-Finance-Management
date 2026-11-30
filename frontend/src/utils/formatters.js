/**
 * Financial & Date Formatting Utilities
 */

export function formatINR(amount) {
  if (amount === undefined || amount === null || isNaN(amount)) return '₹0.00';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

export function formatDate(dateInput) {
  if (!dateInput) return '—';
  const d = new Date(dateInput);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatDateTime(dateInput) {
  if (!dateInput) return '—';
  const d = new Date(dateInput);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function getFinanceBadge(type, t) {
  const isFunc = typeof t === 'function';
  switch (type) {
    case 'MONTHLY':
      return {
        label: isFunc ? t('nav.monthlyFinance', 'Monthly Finance') : 'Monthly Finance',
        bg: 'bg-blue-50 text-blue-700 border-blue-200',
      };
    case 'DAILY':
      return {
        label: isFunc ? t('nav.dailyFinance', 'Daily Finance') : 'Daily Finance',
        bg: 'bg-amber-50 text-amber-700 border-amber-200',
      };
    case 'DAILY_COLLECTION':
    case 'MEATER':
      return {
        label: isFunc ? t('nav.dailyCollection', 'Daily Collection') : 'Daily Collection',
        bg: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      };
    default:
      return {
        label: type,
        bg: 'bg-slate-50 text-slate-700 border-slate-200',
      };
  }
}

export function formatFinanceType(type, t) {
  if (!type) return '';
  const isFunc = typeof t === 'function';
  const normalized = String(type).toUpperCase().replace(/_/g, ' ').trim();
  if (normalized === 'MEATER' || normalized === 'DAILY COLLECTION') return isFunc ? t('nav.dailyCollection', 'DAILY COLLECTION') : 'DAILY COLLECTION';
  if (normalized === 'MONTHLY' || normalized === 'MONTHLY FINANCE') return isFunc ? t('nav.monthlyFinance', 'MONTHLY') : 'MONTHLY';
  if (normalized === 'DAILY' || normalized === 'DAILY FINANCE') return isFunc ? t('nav.dailyFinance', 'DAILY') : 'DAILY';
  return type;
}

export const getVattiBadge = getFinanceBadge;

export function getStatusBadge(status, t) {
  const isFunc = typeof t === 'function';
  switch (status) {
    case 'ACTIVE':
      return { label: isFunc ? t('common.active', 'Active') : 'Active', bg: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
    case 'SETTLED':
      return { label: isFunc ? t('common.settled', 'Settled') : 'Settled', bg: 'bg-blue-50 text-blue-700 border-blue-200' };
    case 'OVERDUE':
      return { label: isFunc ? t('common.overdue', 'Overdue') : 'Overdue', bg: 'bg-rose-50 text-rose-700 border-rose-200' };
    case 'CLOSED':
      return { label: isFunc ? t('common.closed', 'Closed') : 'Closed', bg: 'bg-slate-100 text-slate-700 border-slate-200' };
    case 'CONFIRMED':
      return { label: isFunc ? t('common.confirmed', 'Confirmed') : 'Confirmed', bg: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
    case 'REVERSED':
      return { label: isFunc ? t('common.reversed', 'Reversed') : 'Reversed', bg: 'bg-rose-50 text-rose-700 border-rose-200' };
    case 'PAID':
      return { label: isFunc ? t('common.paid', 'Paid') : 'Paid', bg: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
    case 'PARTIAL':
      return { label: isFunc ? t('common.partial', 'Partial') : 'Partial', bg: 'bg-amber-50 text-amber-700 border-amber-200' };
    case 'MISSED':
      return { label: isFunc ? t('common.missed', 'Missed') : 'Missed', bg: 'bg-rose-50 text-rose-700 border-rose-200' };
    default:
      return { label: status, bg: 'bg-slate-50 text-slate-700 border-slate-200' };
  }
}

export function getMoiSeerBadge(type) {
  if (type === 'MONEY') {
    return {
      label: 'பணம் (Money)',
      bg: 'bg-emerald-50 text-emerald-800 border-emerald-200',
      dot: 'bg-emerald-500',
    };
  }
  return {
    label: 'பொருள் (Material)',
    bg: 'bg-purple-50 text-purple-800 border-purple-200',
    dot: 'bg-purple-500',
  };
}

/**
 * Calculate completed, due, and unpaid renewal counts for Monthly and Daily Finance
 */
export function calculateRenewalPerformance(loan, asOf = new Date()) {
  if (!loan) {
    return {
      completedRenewals: 0,
      dueRenewalPeriods: 0,
      unpaidRenewals: 0,
      isReconciliationRequired: false,
    };
  }

  // If backend already provided pre-calculated renewal metrics on loanObj
  if (loan.renewalPerformance && typeof loan.renewalPerformance.unpaidRenewals === 'number') {
    return loan.renewalPerformance;
  }

  const origRaw = loan.originalLoanDate || loan.startDate;
  const completed = Math.max(
    0,
    Number(
      loan.legacyRenewalCount !== undefined && loan.legacyRenewalCount !== null
        ? loan.legacyRenewalCount
        : (loan.renewalCount || 0)
    )
  );

  if (!origRaw) {
    return {
      completedRenewals: completed,
      dueRenewalPeriods: 0,
      unpaidRenewals: 0,
      isReconciliationRequired: true,
    };
  }

  const orig = new Date(origRaw);
  const today = new Date(asOf);
  if (isNaN(orig.getTime()) || isNaN(today.getTime())) {
    return {
      completedRenewals: completed,
      dueRenewalPeriods: 0,
      unpaidRenewals: 0,
      isReconciliationRequired: true,
    };
  }

  // Settled, closed, or cancelled loans have no outstanding unpaid renewals
  if (
    loan.status === 'SETTLED' ||
    loan.status === 'CLOSED' ||
    loan.status === 'CANCELLED' ||
    loan.status === 'REVERSED'
  ) {
    return {
      completedRenewals: completed,
      dueRenewalPeriods: completed,
      unpaidRenewals: 0,
      isReconciliationRequired: false,
    };
  }

  const origDay = new Date(orig.getFullYear(), orig.getMonth(), orig.getDate());
  const todayDay = new Date(today.getFullYear(), today.getMonth(), today.getDate());

  if (todayDay < origDay) {
    return {
      completedRenewals: completed,
      dueRenewalPeriods: 0,
      unpaidRenewals: 0,
      isReconciliationRequired: false,
    };
  }

  let duePeriods = 0;
  const isDaily = loan.vattiType === 'DAILY';

  if (isDaily) {
    // 10-calendar-day periods: count periods whose due dates have arrived (k * 10 days)
    const diffMs = todayDay.getTime() - origDay.getTime();
    const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
    duePeriods = Math.max(0, Math.floor(diffDays / 10));
  } else {
    // Calendar-month renewal periods: count months whose due dates have arrived
    let months = (todayDay.getFullYear() - origDay.getFullYear()) * 12 + (todayDay.getMonth() - origDay.getMonth());
    if (todayDay.getDate() < origDay.getDate()) {
      const daysInOrigMonth = new Date(origDay.getFullYear(), origDay.getMonth() + 1, 0).getDate();
      const daysInTodayMonth = new Date(todayDay.getFullYear(), todayDay.getMonth() + 1, 0).getDate();
      if (!(origDay.getDate() === daysInOrigMonth && todayDay.getDate() === daysInTodayMonth)) {
        months = Math.max(0, months - 1);
      }
    }
    duePeriods = Math.max(0, months);
  }

  const unpaid = Math.max(0, duePeriods - completed);

  return {
    completedRenewals: completed,
    dueRenewalPeriods: duePeriods,
    unpaidRenewals: unpaid,
    isReconciliationRequired: false,
  };
}
