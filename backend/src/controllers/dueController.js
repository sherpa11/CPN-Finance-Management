const { DateTime } = require('luxon');
const Loan = require('../models/Loan');
const { toRupees, calculateDailyPenalty, getAuthoritativeLoanFinancials } = require('../services/calculationEngine');
const CONSTANTS = require('../config/constants');
const { escapeRegex } = require('../utils/sanitize');
const { buildDailyCollectionAccountMap, getLinkedDcAccount } = require('../utils/dcLookup');

const TIMEZONE = CONSTANTS.DEFAULT_TIMEZONE;

function getLoanDailyPenaltyRate(loan) {
  if (loan.overduePenaltyRate !== undefined && loan.overduePenaltyRate !== null && !isNaN(loan.overduePenaltyRate) && Number(loan.overduePenaltyRate) > 0) {
    return Number(loan.overduePenaltyRate);
  }
  if (loan.interestRatePercent !== undefined && loan.interestRatePercent !== null && Number(loan.interestRatePercent) > 0) {
    return Number(loan.interestRatePercent);
  }
  if (loan.upfrontInterestPaise > 0 && (loan.grossPrincipalPaise > 0 || loan.principalPaise > 0)) {
    const gross = loan.grossPrincipalPaise || loan.principalPaise;
    return Number(((loan.upfrontInterestPaise / gross) * 100).toFixed(4));
  }
  if (loan.penaltyRatePercent !== undefined && loan.penaltyRatePercent !== null && Number(loan.penaltyRatePercent) > 0 && Number(loan.penaltyRatePercent) !== 2.0) {
    return Number(loan.penaltyRatePercent);
  }
  return 10.0;
}

const getDuesList = async (req, res, next) => {
  try {
    const vattiType = req.query.financeType || req.query.vattiType;
    const {
      filter = 'ALL',
      search,
      sortBy = 'dueDate',
      sortOrder = 'asc',
      customStartDate,
      customEndDate,
      page = 1,
      limit = 50,
    } = req.query;

    const today = DateTime.now().setZone(TIMEZONE).startOf('day');
    const query = {
      status: { $in: [CONSTANTS.LOAN_STATUS.ACTIVE, CONSTANTS.LOAN_STATUS.OVERDUE] },
    };

    if (vattiType && vattiType !== 'ALL') {
      if (vattiType === 'DAILY_COLLECTION' || vattiType === 'MEATER') {
        query.vattiType = { $in: ['DAILY_COLLECTION', 'MEATER'] };
      } else {
        query.vattiType = vattiType;
      }
    }

    if (filter === 'TODAY') {
      const startOfDay = today.toJSDate();
      const endOfDay = today.endOf('day').toJSDate();
      query.dueDate = { $gte: startOfDay, $lte: endOfDay };
    } else if (filter === 'TOMORROW') {
      const tomorrow = today.plus({ days: 1 });
      query.dueDate = { $gte: tomorrow.toJSDate(), $lte: tomorrow.endOf('day').toJSDate() };
    } else if (filter === 'NEXT_7_DAYS') {
      const start = today.toJSDate();
      const end = today.plus({ days: 7 }).endOf('day').toJSDate();
      query.dueDate = { $gte: start, $lte: end };
    } else if (filter === 'OVERDUE') {
      query.dueDate = { $lt: today.toJSDate() };
      query.status = { $ne: CONSTANTS.LOAN_STATUS.SETTLED };
    } else if (filter === 'COMPLETED') {
      query.status = CONSTANTS.LOAN_STATUS.SETTLED;
    } else if (filter === 'CUSTOM' && (customStartDate || customEndDate)) {
      query.dueDate = {};
      if (customStartDate) query.dueDate.$gte = new Date(customStartDate);
      if (customEndDate) {
        const end = new Date(customEndDate);
        end.setHours(23, 59, 59, 999);
        query.dueDate.$lte = end;
      }
    }

    if (search && search.trim()) {
      const searchRegex = new RegExp(escapeRegex(search.trim()), 'i');
      query.$or = [
        { customerName: searchRegex },
        { customerMobile: searchRegex },
        { customerCode: searchRegex },
        { loanId: searchRegex },
      ];
    }

    // Sorting
    const sort = {};
    const orderDirection = sortOrder === 'desc' ? -1 : 1;
    if (sortBy === 'outstandingAmount') {
      sort.outstandingPrincipalPaise = orderDirection;
    } else if (sortBy === 'customerName') {
      sort.customerName = orderDirection;
    } else if (sortBy === 'vattiType' || sortBy === 'financeType') {
      sort.vattiType = orderDirection;
    } else {
      sort.dueDate = orderDirection;
    }

    const [total, loans] = await Promise.all([
      Loan.countDocuments(query),
      Loan.find(query)
        .select('loanId customerId customerCode customerName customerMobile vattiType principalPaise grossPrincipalPaise originalPrincipalPaise upfrontInterestPaise interestRatePercent accruedInterestPaise outstandingPrincipalPaise outstandingInterestPaise totalPrincipalPaidPaise totalInterestPaidPaise currentPeriodInterestPaise currentPeriodStartDate currentPeriodDueDate renewalCount legacyRenewalCount renewalHistory originalLoanDate legacyLastPaidThroughDate calculationConfigSnapshot dailyInstalmentPaise totalDurationDays penaltyPaidPaise overduePenaltyRate penaltyRatePercent settledDate startDate dueDate status')
        .sort(sort)
        .skip((page - 1) * limit)
        .limit(Number(limit))
        .lean(),
    ]);

    const dcAccountMap = await buildDailyCollectionAccountMap(loans);

    const formatted = loans.map((l) => {
      const fin = getAuthoritativeLoanFinancials(l, today, getLinkedDcAccount(dcAccountMap, l));
      const diffDays = fin.diffDays;
      const isDueForRenewal = diffDays <= 0 && fin.outstandingPrincipalPaise > 0;
      const currentPeriodInterestPaise = l.currentPeriodInterestPaise || Math.round((fin.grossPrincipalPaise * (l.interestRatePercent || 0)) / 100);

      return {
        id: l._id,
        loanId: l.loanId,
        customerId: l.customerId,
        customerCode: l.customerCode,
        customerName: l.customerName,
        customerMobile: l.customerMobile,
        financeType: (l.vattiType === 'MEATER' || l.vattiType === 'DAILY_COLLECTION') ? 'DAILY COLLECTION' : l.vattiType,
        vattiType: (l.vattiType === 'MEATER' || l.vattiType === 'DAILY_COLLECTION') ? 'DAILY_COLLECTION' : l.vattiType,
        principalRupees: fin.grossPrincipalRupees,
        grossPrincipalRupees: fin.grossPrincipalRupees,
        interestRatePercent: l.interestRatePercent,
        interestToBePaidRupees: fin.interestToBePaidRupees,
        interestToBePaidPaise: fin.interestToBePaidPaise,
        accruedInterestRupees: fin.interestToBePaidRupees,
        outstandingPrincipalRupees: fin.outstandingPrincipalRupees,
        outstandingInterestRupees: fin.interestToBePaidRupees,
        totalOutstandingRupees: fin.totalOutstandingRupees,
        penaltyOutstandingRupees: fin.penaltyOutstandingRupees,
        totalAmountToCloseRupees: fin.totalOutstandingRupees,
        lastDuePaidDate: fin.lastDuePaidDate,
        renewalCount: fin.completedRenewals,
        unpaidRenewals: fin.unpaidRenewalPeriods,
        currentPeriodInterestRupees: toRupees(currentPeriodInterestPaise),
        isDueForRenewal,
        penaltyBreakdown: fin.penaltyBreakdown,
        startDate: l.startDate,
        dueDate: l.dueDate,
        daysRemainingOrOverdue: diffDays,
        dueStatus: diffDays < 0 ? 'OVERDUE' : diffDays === 0 ? 'DUE_TODAY' : 'UPCOMING',
        status: l.status,
      };
    });

    res.json({
      success: true,
      total,
      page: Number(page),
      totalPages: Math.ceil(total / limit),
      dues: formatted,
    });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  getDuesList,
};
