/**
 * CPN RAJA – VATTI MANAGEMENT SYSTEM
 * Notification Evaluation & Management Engine
 * 
 * Features:
 * - Persistent MongoDB-backed notifications
 * - Backend evaluation using Asia/Kolkata business dates
 * - Duplicate prevention via dedupKey
 * - Categories: UPCOMING, DUE_TODAY, OVERDUE, COMPLETED
 * - Modular design ready for WhatsApp API in future phase
 */

const { DateTime } = require('luxon');
const Loan = require('../models/Loan');
const Customer = require('../models/Customer');
const Notification = require('../models/Notification');
const CalculationConfiguration = require('../models/CalculationConfiguration');
const {
  calculateLoanInterest,
  calculateDailyPenalty,
  getLoanDailyPenaltyRate,
  calculateRenewalPerformance,
} = require('./calculationEngine');
const CONSTANTS = require('../config/constants');

const TIMEZONE = CONSTANTS.DEFAULT_TIMEZONE;

/**
 * Get current business date in Asia/Kolkata
 */
function getBusinessToday() {
  return DateTime.now().setZone(TIMEZONE).startOf('day');
}

/**
 * Evaluates active loans and synchronizes notifications in MongoDB
 */
async function evaluateDueNotifications() {
  const today = getBusinessToday();

  // Load configured reminder window (e.g. 3 days)
  let reminderDays = CONSTANTS.DEFAULT_REMINDER_DAYS;
  const businessConfig = await CalculationConfiguration.findOne({ configType: 'BUSINESS', isActive: true });
  if (businessConfig && businessConfig.settings && businessConfig.settings.reminderDays !== undefined) {
    reminderDays = Number(businessConfig.settings.reminderDays);
  }

  // Fetch all loans that are not CLOSED (optimized with lean and customer projection)
  const loans = await Loan.find({
    status: { $in: [CONSTANTS.LOAN_STATUS.ACTIVE, CONSTANTS.LOAN_STATUS.OVERDUE, CONSTANTS.LOAN_STATUS.SETTLED] }
  })
    .populate('customerId', 'name mobileNumber customerId address')
    .lean();

  const generatedOrUpdated = [];

  for (const loan of loans) {
    const customer = loan.customerId;
    if (!customer) continue;

    // Due date comparison in Asia/Kolkata
    const dueKolkata = DateTime.fromJSDate(loan.dueDate, { zone: TIMEZONE }).startOf('day');
    const diffDays = Math.round(dueKolkata.diff(today, 'days').days); // >0 upcoming, 0 today, <0 overdue

    const isDailyCollection = loan.vattiType === 'DAILY_COLLECTION' || loan.vattiType === 'MEATER';
    const isMonthlyOrDaily = loan.vattiType === 'MONTHLY' || loan.vattiType === 'DAILY';

    let accruedInterestPaise = 0;
    let outstandingInterestPaise = 0;
    let interestToBePaidPaise = 0;
    let unpaidRenewalPeriods = 0;
    let fixedRenewalInterestPaise = 0;
    let penaltyOutstandingPaise = 0;
    let dcScheme = '';
    let isReconciliationRequired = false;

    if (isDailyCollection) {
      // Daily Collection Rules:
      // Scheme A (Upfront Deduction): Upfront interest was deducted at disbursement.
      // There is NO elapsed-time accrued interest. Accrued interest is strictly ₹0.00.
      // Outstanding interest / Interest to be Paid is strictly ₹0.00.
      // Scheme B (Extended Days): Days 101+ are scheduled additional interest days.
      // Outstanding interest is remaining unpaid scheduled extended-day interest only (NOT compounding or age-based).
      const isSchemeB = loan.calculationConfigSnapshot?.scheme === 'EXTENDED_DAYS';
      dcScheme = isSchemeB ? 'EXTENDED_DAYS' : 'UPFRONT_DEDUCTION';

      if (isSchemeB) {
        const dailyInstalment = loan.dailyInstalmentPaise || (loan.totalDurationDays ? Math.floor((loan.principalPaise || 0) / 100) : 0);
        const addDays = loan.calculationConfigSnapshot?.additionalInterestDays || 10;
        const totalExtendedInterest = addDays * dailyInstalment;
        outstandingInterestPaise = Math.max(0, totalExtendedInterest - (loan.totalInterestPaidPaise || 0));
        interestToBePaidPaise = outstandingInterestPaise;
        accruedInterestPaise = 0; // Not elapsed-time interest
      } else {
        accruedInterestPaise = 0;
        outstandingInterestPaise = 0;
        interestToBePaidPaise = 0;
      }

      // Calculate account-specific overdue penalty if overdue
      if (diffDays < 0 && loan.status !== CONSTANTS.LOAN_STATUS.SETTLED && (loan.outstandingPrincipalPaise > 0 || outstandingInterestPaise > 0)) {
        const dailyInstalmentPaise = loan.dailyInstalmentPaise || (loan.totalDurationDays ? Math.floor((loan.principalPaise || 0) / loan.totalDurationDays) : Math.floor((loan.principalPaise || 0) / 10));
        const penaltyCalc = calculateDailyPenalty({
          grossPrincipalPaise: loan.grossPrincipalPaise || loan.principalPaise,
          dailyRepaymentAmountPaise: dailyInstalmentPaise,
          totalDurationDays: loan.totalDurationDays,
          upfrontInterestPaise: loan.upfrontInterestPaise,
          dueDate: loan.dueDate,
          asOfDate: today.toJSDate(),
          isFullyRepaid: loan.outstandingPrincipalPaise === 0 && outstandingInterestPaise === 0,
          fullRepaymentDate: loan.settledDate || null,
          penaltyPaidPaise: loan.penaltyPaidPaise || 0,
          penaltyRatePercent: getLoanDailyPenaltyRate(loan),
        });
        penaltyOutstandingPaise = penaltyCalc ? penaltyCalc.penaltyOutstandingPaise : 0;
      }

      // Heal derived fields on the loan model so they never store phantom accrued interest
      loan.accruedInterestPaise = 0;
      loan.outstandingInterestPaise = outstandingInterestPaise;
      loan.interestToBePaidPaise = interestToBePaidPaise;
      loan.penaltyOutstandingPaise = penaltyOutstandingPaise;
    } else if (loan.status === CONSTANTS.LOAN_STATUS.ACTIVE || loan.status === CONSTANTS.LOAN_STATUS.OVERDUE) {
      if (isMonthlyOrDaily) {
        // Renewal Workflow:
        // First month (Monthly) or initial 10-day period (Daily) interest is deducted upfront.
        // Upfront interest is already paid/retained. It must not appear as unpaid interest.
        // Every subsequent unpaid renewal period requires the configured renewal interest.
        // Formula: Interest to be Paid = Number of Unpaid Renewal Periods × Fixed Renewal Interest
        // Interest does not compound.
        const renewalPerf = calculateRenewalPerformance({
          vattiType: loan.vattiType,
          originalLoanDate: loan.originalLoanDate || loan.startDate,
          startDate: loan.startDate,
          renewalCount: loan.renewalCount || 0,
          legacyRenewalCount: loan.legacyRenewalCount,
          status: loan.status,
          asOfDate: today.toJSDate(),
        });

        unpaidRenewalPeriods = renewalPerf.unpaidRenewals || 0;
        isReconciliationRequired = !!renewalPerf.isReconciliationRequired;

        const grossPrincipalPaise = loan.grossPrincipalPaise || loan.originalPrincipalPaise || loan.principalPaise || 0;
        fixedRenewalInterestPaise = loan.currentPeriodInterestPaise ||
          (loan.calculationConfigSnapshot?.renewalInterestRupees ? Math.round(Number(loan.calculationConfigSnapshot.renewalInterestRupees) * 100) : 0) ||
          Math.round((grossPrincipalPaise * (loan.interestRatePercent || 0)) / 100);

        interestToBePaidPaise = Math.max(0, unpaidRenewalPeriods * fixedRenewalInterestPaise);
        outstandingInterestPaise = interestToBePaidPaise;
        accruedInterestPaise = interestToBePaidPaise;

        loan.accruedInterestPaise = 0;
        loan.outstandingInterestPaise = outstandingInterestPaise;
        loan.interestToBePaidPaise = interestToBePaidPaise;
        loan.unpaidRenewals = unpaidRenewalPeriods;
      } else {
        const calc = calculateLoanInterest({
          vattiType: loan.vattiType,
          principalPaise: loan.outstandingPrincipalPaise,
          ratePercent: loan.interestRatePercent,
          startDate: loan.startDate,
          asOfDate: today.toJSDate(),
          config: loan.calculationConfigSnapshot,
        });
        const totalCalcInterest = calc.interestPaise || 0;
        const totalInterestPaid = loan.totalInterestPaidPaise || 0;
        interestToBePaidPaise = Math.max(0, totalCalcInterest - totalInterestPaid);
        outstandingInterestPaise = interestToBePaidPaise;
        accruedInterestPaise = interestToBePaidPaise;
        loan.accruedInterestPaise = 0;
        loan.outstandingInterestPaise = outstandingInterestPaise;
        loan.interestToBePaidPaise = interestToBePaidPaise;
      }
    }

    const outstandingPrincipalPaise = loan.outstandingPrincipalPaise || 0;
    // Total Outstanding Formula:
    // Scheme A: Unpaid Scheduled Principal + Outstanding Penalty
    // Scheme B: Unpaid Scheduled Principal + Unpaid Extended Interest + Outstanding Penalty
    // Monthly & Daily Finance: Outstanding Principal + Interest to be Paid (Unpaid Renewal Interest)
    const totalOutstandingPaise = isDailyCollection
      ? (outstandingPrincipalPaise + outstandingInterestPaise + penaltyOutstandingPaise)
      : (outstandingPrincipalPaise + interestToBePaidPaise);

    let category = null;

    if (loan.status === CONSTANTS.LOAN_STATUS.SETTLED || totalOutstandingPaise === 0) {
      category = CONSTANTS.NOTIFICATION_CATEGORIES.COMPLETED;
    } else if (diffDays < 0) {
      category = CONSTANTS.NOTIFICATION_CATEGORIES.OVERDUE;
      // Mark loan status as OVERDUE in database if currently ACTIVE
      if (loan.status === CONSTANTS.LOAN_STATUS.ACTIVE) {
        loan.status = CONSTANTS.LOAN_STATUS.OVERDUE;
        await Loan.findByIdAndUpdate(loan._id, { status: CONSTANTS.LOAN_STATUS.OVERDUE });
      }
    } else if (diffDays === 0) {
      category = CONSTANTS.NOTIFICATION_CATEGORIES.DUE_TODAY;
    } else if (diffDays > 0 && diffDays <= reminderDays) {
      category = CONSTANTS.NOTIFICATION_CATEGORIES.UPCOMING;
    }

    if (!category) {
      continue; // Far future due date beyond reminder window
    }

    // Deduplication Key: `${loan._id}-${category}-${dueKolkata.toISODate()}`
    const dedupKey = `${loan._id}-${category}-${dueKolkata.toISODate()}`;

    // Upsert notification
    const existing = await Notification.findOne({ dedupKey });

    if (existing) {
      // Update financial values in case payments or accruals occurred
      existing.principalPaise = loan.principalPaise;
      existing.upfrontInterestPaise = loan.upfrontInterestPaise || 0;
      existing.penaltyOutstandingPaise = penaltyOutstandingPaise;
      existing.scheme = dcScheme;
      existing.interestToBePaidPaise = interestToBePaidPaise;
      existing.unpaidRenewalPeriods = unpaidRenewalPeriods;
      existing.renewalInterestPaise = fixedRenewalInterestPaise;
      existing.accruedInterestPaise = accruedInterestPaise;
      existing.outstandingPrincipalPaise = outstandingPrincipalPaise;
      existing.outstandingInterestPaise = outstandingInterestPaise;
      existing.totalOutstandingPaise = totalOutstandingPaise;
      existing.daysRemainingOrOverdue = diffDays;
      if (category === CONSTANTS.NOTIFICATION_CATEGORIES.COMPLETED && existing.status !== CONSTANTS.NOTIFICATION_STATUS.RESOLVED) {
        existing.status = CONSTANTS.NOTIFICATION_STATUS.RESOLVED;
        existing.resolvedAt = new Date();
        existing.resolvedReason = 'Loan fully settled';
      }
      await existing.save();
      generatedOrUpdated.push(existing);
    } else {
      const notification = new Notification({
        notificationId: `NOTIF-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`,
        category,
        customerId: customer._id,
        loanId: loan._id,
        customerName: customer.name,
        mobileNumber: customer.mobileNumber,
        loanCode: loan.loanId,
        vattiType: loan.vattiType,
        principalPaise: loan.principalPaise,
        upfrontInterestPaise: loan.upfrontInterestPaise || 0,
        penaltyOutstandingPaise,
        scheme: dcScheme,
        interestToBePaidPaise,
        unpaidRenewalPeriods,
        renewalInterestPaise: fixedRenewalInterestPaise,
        accruedInterestPaise,
        outstandingPrincipalPaise,
        outstandingInterestPaise,
        totalOutstandingPaise,
        dueDate: loan.dueDate,
        daysRemainingOrOverdue: diffDays,
        status: category === CONSTANTS.NOTIFICATION_CATEGORIES.COMPLETED 
          ? CONSTANTS.NOTIFICATION_STATUS.RESOLVED 
          : CONSTANTS.NOTIFICATION_STATUS.ACTIVE,
        dedupKey,
      });

      await notification.save();
      generatedOrUpdated.push(notification);

      // Modular future hook for WhatsApp Business API
      triggerFutureWhatsAppHook({
        notification,
        customer,
        loan,
        diffDays,
      });
    }
  }

  return {
    evaluatedAt: today.toISO(),
    reminderDays,
    count: generatedOrUpdated.length,
  };
}

/**
 * Modular Future Hook for WhatsApp Business API
 * Does not call external APIs in Release 1, but provides the exact architectural hook
 */
function triggerFutureWhatsAppHook(payload) {
  // Release 1 requirement: Do not implement WhatsApp messaging yet.
  // This clean modular interface ensures that adding WhatsApp Business API
  // in the next phase requires zero refactoring of notification triggers.
  if (process.env.ENABLE_WHATSAPP_TEST === 'true') {
    console.log('[Future WhatsApp Hook Prepared]', payload.notification.notificationId);
  }
}

/**
 * Acknowledge a notification
 */
async function acknowledgeNotification(notificationId, username) {
  const notif = await Notification.findOne({
    $or: [{ notificationId }, { _id: notificationId }]
  });

  if (!notif) {
    throw new Error('Notification not found');
  }

  notif.status = CONSTANTS.NOTIFICATION_STATUS.ACKNOWLEDGED;
  notif.acknowledgedAt = new Date();
  notif.acknowledgedBy = username || 'CPN Raja';
  await notif.save();
  return notif;
}

module.exports = {
  getBusinessToday,
  evaluateDueNotifications,
  acknowledgeNotification,
  triggerFutureWhatsAppHook,
};
