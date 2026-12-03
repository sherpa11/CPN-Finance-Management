const DailyCollectionAccount = require('../models/DailyCollectionAccount');
const DailyCollectionPayment = require('../models/DailyCollectionPayment');
const Customer = require('../models/Customer');
const Loan = require('../models/Loan');
const Transaction = require('../models/Transaction');
const Collection = require('../models/Collection');
const { invalidateDashboardCache } = require('./dashboardController');
const {
  generateCollectionId,
  generateReceiptNumber,
} = require('./collectionController');
const { logAuditEvent } = require('../services/auditService');
const { runInTransaction } = require('../services/transactionHelper');
const {
  toPaise,
  toRupees,
  formatINR,
  getKolkataDate,
  calculateDailyCollectionSchemeA,
  calculateDailyCollectionSchemeB,
  calculateDailyPenalty,
  resolveDailyCollectionLastDuePaidDate,
} = require('../services/calculationEngine');
const CONSTANTS = require('../config/constants');
const { DateTime } = require('luxon');
const { escapeRegex } = require('../utils/sanitize');
const { evaluateDueNotifications } = require('../services/notificationService');

// Resolve the overdue penalty rate for a Daily Collection account:
// The overdue penalty matches the interest amount/rate that was put for the entire principal amount (not a 2% constant)
function getDailyCollectionPenaltyRate(acc) {
  if (acc.overduePenaltyRate !== undefined && acc.overduePenaltyRate !== null && !isNaN(acc.overduePenaltyRate) && Number(acc.overduePenaltyRate) > 0) {
    return Number(acc.overduePenaltyRate);
  }
  // Upfront interest percent that was put for the entire principal amount (e.g. 10%)
  if (acc.upfrontInterestPercent !== undefined && acc.upfrontInterestPercent !== null && Number(acc.upfrontInterestPercent) > 0) {
    return Number(acc.upfrontInterestPercent);
  }
  // If upfrontInterestPaise is present and grossPrincipalPaise > 0
  if (acc.upfrontInterestPaise > 0 && acc.grossPrincipalPaise > 0) {
    return Number(((acc.upfrontInterestPaise / acc.grossPrincipalPaise) * 100).toFixed(4));
  }
  // If Scheme B additional interest days (e.g. 10 days = 10%)
  if (acc.additionalInterestDays > 0) {
    return Number(acc.additionalInterestDays * 1);
  }
  if (acc.interestRatePercent !== undefined && acc.interestRatePercent !== null && Number(acc.interestRatePercent) > 0) {
    return Number(acc.interestRatePercent);
  }
  if (acc.penaltyRatePercent !== undefined && acc.penaltyRatePercent !== null && Number(acc.penaltyRatePercent) > 0 && Number(acc.penaltyRatePercent) !== 2.0) {
    return Number(acc.penaltyRatePercent);
  }
  return 10.0;
}

// Generate sequential Account ID e.g. CPN-DC-0001 (collision-safe)
async function generateDailyCollectionAccountId() {
  const [accList, collectionList] = await Promise.all([
    DailyCollectionAccount.find({}, { accountId: 1 }).lean(),
    Collection.find({ idempotencyKey: { $regex: /^UPFRONT-CPN-DC-/ } }, { idempotencyKey: 1, loanCode: 1 }).lean(),
  ]);

  let maxSeq = 0;
  for (const a of accList) {
    if (a.accountId) {
      const match = a.accountId.match(/CPN-DC-(\d+)/);
      if (match) {
        const num = parseInt(match[1], 10);
        if (num > maxSeq) maxSeq = num;
      }
    }
  }

  for (const c of collectionList) {
    if (c.loanCode) {
      const match = c.loanCode.match(/CPN-DC-(\d+)/);
      if (match) {
        const num = parseInt(match[1], 10);
        if (num > maxSeq) maxSeq = num;
      }
    }
    if (c.idempotencyKey) {
      const match = c.idempotencyKey.match(/UPFRONT-CPN-DC-(\d+)/);
      if (match) {
        const num = parseInt(match[1], 10);
        if (num > maxSeq) maxSeq = num;
      }
    }
  }

  let nextSeq = maxSeq + 1;
  let candidate = `CPN-DC-${String(nextSeq).padStart(4, '0')}`;

  while (
    (await DailyCollectionAccount.exists({ accountId: candidate })) ||
    (await Collection.exists({
      $or: [
        { loanCode: candidate },
        { idempotencyKey: `UPFRONT-${candidate}` },
        { idempotencyKey: { $regex: new RegExp(`^UPFRONT-${candidate}`) } },
      ],
    }))
  ) {
    nextSeq++;
    candidate = `CPN-DC-${String(nextSeq).padStart(4, '0')}`;
  }

  return candidate;
}

// Generate sequential Payment ID e.g. DCP-2026-0001
async function generateDailyPaymentId() {
  const year = DateTime.now().setZone(CONSTANTS.DEFAULT_TIMEZONE).year;
  const lastPayment = await DailyCollectionPayment.findOne().sort({ paymentId: -1 });
  let maxSeq = 0;
  if (lastPayment && lastPayment.paymentId) {
    const match = lastPayment.paymentId.match(/DCP-\d+-(\d+)/);
    if (match) {
      maxSeq = parseInt(match[1], 10);
    }
  }
  let nextSeq = maxSeq + 1;
  let candidate = `DCP-${year}-${String(nextSeq).padStart(4, '0')}`;

  while (await DailyCollectionPayment.exists({ paymentId: candidate })) {
    nextSeq++;
    candidate = `DCP-${year}-${String(nextSeq).padStart(4, '0')}`;
  }

  return candidate;
}

async function generateLoanId() {
  const [loanList, collectionList, txnList] = await Promise.all([
    Loan.find({}, { loanId: 1 }).lean(),
    Collection.find({}, { loanCode: 1, idempotencyKey: 1 }).lean(),
    Transaction.find({ referenceId: { $regex: /^CPN-LN-\d+/ } }, { referenceId: 1 }).lean(),
  ]);

  let maxSeq = 0;
  for (const l of loanList) {
    if (l.loanId) {
      const match = l.loanId.match(/CPN-LN-(\d+)/);
      if (match) {
        const num = parseInt(match[1], 10);
        if (num > maxSeq) maxSeq = num;
      }
    }
  }

  for (const c of collectionList) {
    if (c.loanCode) {
      const match = c.loanCode.match(/CPN-LN-(\d+)/);
      if (match) {
        const num = parseInt(match[1], 10);
        if (num > maxSeq) maxSeq = num;
      }
    }
    if (c.idempotencyKey) {
      const match = c.idempotencyKey.match(/UPFRONT-CPN-LN-(\d+)/);
      if (match) {
        const num = parseInt(match[1], 10);
        if (num > maxSeq) maxSeq = num;
      }
    }
  }

  for (const t of txnList) {
    if (t.referenceId) {
      const match = t.referenceId.match(/CPN-LN-(\d+)/);
      if (match) {
        const num = parseInt(match[1], 10);
        if (num > maxSeq) maxSeq = num;
      }
    }
  }

  let nextSeq = maxSeq + 1;
  let candidate = `CPN-LN-${String(nextSeq).padStart(4, '0')}`;

  while (
    (await Loan.exists({ loanId: candidate })) ||
    (await Collection.exists({
      $or: [
        { loanCode: candidate },
        { idempotencyKey: `UPFRONT-${candidate}` },
        { idempotencyKey: { $regex: new RegExp(`^UPFRONT-${candidate}`) } },
      ],
    }))
  ) {
    nextSeq++;
    candidate = `CPN-LN-${String(nextSeq).padStart(4, '0')}`;
  }

  return candidate;
}

async function generateTransactionId(offset = 0) {
  const txnList = await Transaction.find({}, { transactionId: 1 }).lean();
  let maxSeq = 0;
  for (const t of txnList) {
    if (t.transactionId) {
      const match = t.transactionId.match(/CPN-TXN-(\d+)/);
      if (match) {
        const num = parseInt(match[1], 10);
        if (num > maxSeq) maxSeq = num;
      }
    }
  }

  let nextSeq = maxSeq + 1 + offset;
  let candidate = `CPN-TXN-${String(nextSeq).padStart(5, '0')}`;

  while (await Transaction.exists({ transactionId: candidate })) {
    nextSeq++;
    candidate = `CPN-TXN-${String(nextSeq).padStart(5, '0')}`;
  }

  return candidate;
}

/**
 * Preview Daily Collection calculation
 */
const previewDailyCollection = async (req, res, next) => {
  try {
    const {
      grossPrincipal,
      upfrontInterestRupees,
      upfrontInterestPercent,
      overduePenaltyRate,
      penaltyRatePercent,
      totalDurationDays = 100,
      startDate = new Date(),
    } = req.body;
    const scheme = req.body.scheme || 'UPFRONT_DEDUCTION';

    const grossPaise = toPaise(grossPrincipal);
    if (grossPaise <= 0) {
      return res.status(400).json({ success: false, message: 'Gross principal must be greater than zero.' });
    }

    const duration = Number(totalDurationDays) === 70 ? 70 : 100;
    const upfrontPaise = upfrontInterestRupees !== undefined && upfrontInterestRupees !== '' ? toPaise(upfrontInterestRupees) : undefined;
    const calculation = calculateDailyCollectionSchemeA({
      grossLoanAmountPaise: grossPaise,
      upfrontInterestPaise: upfrontPaise,
      upfrontInterestPercent: upfrontInterestPercent !== undefined && upfrontInterestPercent !== '' ? Number(upfrontInterestPercent) : undefined,
      startDate,
      totalDurationDays: duration,
    });

    const penaltyRate = overduePenaltyRate !== undefined && overduePenaltyRate !== '' && !isNaN(overduePenaltyRate)
      ? Number(overduePenaltyRate)
      : (penaltyRatePercent !== undefined && penaltyRatePercent !== '' && !isNaN(penaltyRatePercent)
        ? Number(penaltyRatePercent)
        : (calculation.upfrontInterestPercent || 10.0));
    const totalInterestPaise = calculation.upfrontInterestPaise > 0
      ? calculation.upfrontInterestPaise
      : Math.round((calculation.grossPrincipalPaise * penaltyRate) / 100);
    const dailyPenaltyPaise = duration > 0 ? Math.round(totalInterestPaise / duration) : Math.round((calculation.grossPrincipalPaise * penaltyRate) / 100);

    res.json({
      success: true,
      preview: {
        scheme: calculation.scheme,
        schemeLabel: calculation.schemeLabel,
        grossPrincipalRupees: toRupees(calculation.grossPrincipalPaise),
        grossPrincipalPaise: calculation.grossPrincipalPaise,
        upfrontInterestRupees: toRupees(calculation.upfrontInterestPaise),
        upfrontInterestPaise: calculation.upfrontInterestPaise,
        upfrontInterestPercent: calculation.upfrontInterestPercent,
        overduePenaltyRate: penaltyRate,
        penaltyRatePercent: penaltyRate,
        dailyPenaltyRupees: toRupees(dailyPenaltyPaise),
        dailyPenaltyPaise,
        netDisbursementRupees: toRupees(calculation.netDisbursementPaise),
        netDisbursementPaise: calculation.netDisbursementPaise,
        dailyInstalmentRupees: toRupees(calculation.dailyInstalmentPaise),
        dailyInstalmentPaise: calculation.dailyInstalmentPaise,
        principalRepaymentDays: calculation.principalRepaymentDays,
        additionalInterestDays: calculation.additionalInterestDays,
        additionalInterestRupees: toRupees(calculation.additionalInterestPaise || 0),
        additionalInterestPaise: calculation.additionalInterestPaise || 0,
        totalDurationDays: calculation.totalDurationDays,
        totalRepaymentRupees: toRupees(calculation.totalRepaymentPaise),
        totalRepaymentPaise: calculation.totalRepaymentPaise,
        startDate: calculation.startDate,
        expectedCompletionDate: calculation.expectedCompletionDate,
        scheduleSummary: {
          totalDays: calculation.schedule.length,
          day1ExpectedRupees: toRupees(calculation.schedule[0].expectedPaise),
          day100ExpectedRupees: toRupees(calculation.schedule[calculation.schedule.length - 1].expectedPaise),
          finalDayExpectedRupees: toRupees(calculation.schedule[calculation.schedule.length - 1].expectedPaise),
          additionalDaysCount: calculation.additionalInterestDays,
        },
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Create New Daily Collection Account
 */
const createDailyCollectionAccount = async (req, res, next) => {
  try {
    const {
      customerId,
      grossPrincipal,
      upfrontInterestRupees,
      upfrontInterestPercent,
      overduePenaltyRate,
      penaltyRatePercent,
      additionalInterestDays,
      totalDurationDays = 100,
      startDate = new Date(),
      remarks,
    } = req.body;
    const scheme = req.body.scheme || 'UPFRONT_DEDUCTION';

    if (!customerId) {
      return res.status(400).json({ success: false, message: 'Customer ID is required.' });
    }

    const customer = await Customer.findById(customerId);
    if (!customer) {
      return res.status(404).json({ success: false, message: 'Customer not found.' });
    }

    const grossPaise = toPaise(grossPrincipal);
    if (grossPaise <= 0) {
      return res.status(400).json({ success: false, message: 'Gross principal must be greater than zero.' });
    }

    let userSpecifiedPenaltyRate = null;
    if (overduePenaltyRate !== undefined && overduePenaltyRate !== '') {
      const parsed = Number(overduePenaltyRate);
      if (isNaN(parsed) || parsed < 0) {
        return res.status(400).json({ success: false, message: 'Overdue Penalty Rate (% per day) must be a valid non-negative number.' });
      }
      userSpecifiedPenaltyRate = parsed;
    } else if (penaltyRatePercent !== undefined && penaltyRatePercent !== '') {
      const parsed = Number(penaltyRatePercent);
      if (isNaN(parsed) || parsed < 0) {
        return res.status(400).json({ success: false, message: 'Overdue Penalty Rate (% per day) must be a valid non-negative number.' });
      }
      userSpecifiedPenaltyRate = parsed;
    }

    let calc;
    const duration = Number(totalDurationDays) === 70 ? 70 : 100;
    if (scheme === 'EXTENDED_DAYS') {
      calc = calculateDailyCollectionSchemeB({
        grossPrincipalPaise: grossPaise,
        additionalInterestDays: Number(additionalInterestDays || 10),
        startDate,
      });
    } else {
      const upfrontPaise = upfrontInterestRupees !== undefined && upfrontInterestRupees !== '' ? toPaise(upfrontInterestRupees) : undefined;
      calc = calculateDailyCollectionSchemeA({
        grossLoanAmountPaise: grossPaise,
        upfrontInterestPaise: upfrontPaise,
        upfrontInterestPercent: upfrontInterestPercent !== undefined && upfrontInterestPercent !== '' ? Number(upfrontInterestPercent) : undefined,
        startDate,
        totalDurationDays: duration,
      });
    }

    // Default overdue penalty rate matches the interest rate that was put for the entire principal amount (not a 2% constant)
    const effectivePenaltyRate = userSpecifiedPenaltyRate !== null
      ? userSpecifiedPenaltyRate
      : (calc.scheme === 'UPFRONT_DEDUCTION' ? (calc.upfrontInterestPercent || 10.0) : (calc.additionalInterestDays * 1 || 10.0));

    const accountId = await generateDailyCollectionAccountId();
    const loanId = await generateLoanId();
    const txnId = await generateTransactionId();

    let dcUpfrontColId = null;
    let dcUpfrontReceiptNum = null;
    let dcColTxnId = null;
    if (calc.scheme === 'UPFRONT_DEDUCTION' && calc.upfrontInterestPaise > 0) {
      dcUpfrontColId = await generateCollectionId();
      dcUpfrontReceiptNum = await generateReceiptNumber();
      dcColTxnId = await generateTransactionId(1);
    }

    const result = await runInTransaction(async (session) => {
      // 1. Create DailyCollectionAccount
      const dcAccount = new DailyCollectionAccount({
        accountId,
        customerId: customer._id,
        customerCode: customer.customerId,
        customerName: customer.name,
        customerMobile: customer.mobileNumber,
        loanCode: loanId,
        scheme: calc.scheme,
        grossPrincipalPaise: calc.grossPrincipalPaise,
        upfrontInterestPaise: calc.upfrontInterestPaise,
        upfrontInterestPercent: calc.upfrontInterestPercent,
        netDisbursementPaise: calc.netDisbursementPaise,
        dailyInstalmentPaise: calc.dailyInstalmentPaise,
        principalRepaymentDays: calc.principalRepaymentDays,
        additionalInterestDays: calc.additionalInterestDays,
        totalDurationDays: calc.totalDurationDays,
        totalRepaymentPaise: calc.totalRepaymentPaise,
        totalCollectedPaise: 0,
        principalCollectedPaise: 0,
        interestCollectedPaise: 0,
        outstandingPrincipalPaise: calc.grossPrincipalPaise,
        outstandingInterestPaise: calc.additionalInterestPaise || 0,
        totalOutstandingPaise: calc.totalRepaymentPaise,
        overduePenaltyRate: effectivePenaltyRate,
        penaltyRatePercent: effectivePenaltyRate,
        startDate: new Date(calc.startDate),
        expectedCompletionDate: new Date(calc.expectedCompletionDate),
        status: 'ACTIVE',
        daysCompleted: 0,
        daysMissed: 0,
        daysRemaining: calc.totalDurationDays,
        remarks: remarks || '',
        schedule: calc.schedule,
      });

      await dcAccount.save(session ? { session } : undefined);

      // 2. Create linked Loan record for unified customer statement & portfolio balance
      const loan = new Loan({
        loanId,
        customerId: customer._id,
        customerCode: customer.customerId,
        customerName: customer.name,
        customerMobile: customer.mobileNumber,
        vattiType: 'DAILY_COLLECTION',
        principalPaise: calc.grossPrincipalPaise,
        grossPrincipalPaise: calc.grossPrincipalPaise,
        upfrontInterestPaise: calc.scheme === 'UPFRONT_DEDUCTION' ? (calc.upfrontInterestPaise || 0) : 0,
        interestRatePercent: calc.scheme === 'UPFRONT_DEDUCTION' ? calc.upfrontInterestPercent : (calc.additionalInterestDays * 1),
        overduePenaltyRate: effectivePenaltyRate,
        penaltyRatePercent: effectivePenaltyRate,
        startDate: new Date(calc.startDate),
        dueDate: new Date(calc.expectedCompletionDate),
        status: CONSTANTS.LOAN_STATUS.ACTIVE,
        calculationConfigSnapshot: {
          scheme: calc.scheme,
          upfrontInterestPaise: calc.upfrontInterestPaise,
          additionalInterestDays: calc.additionalInterestDays,
          dailyInstalmentPaise: calc.dailyInstalmentPaise,
          totalDurationDays: calc.totalDurationDays,
          overduePenaltyRate: effectivePenaltyRate,
          penaltyRatePercent: effectivePenaltyRate,
        },
        outstandingPrincipalPaise: calc.grossPrincipalPaise,
        accruedInterestPaise: calc.additionalInterestPaise || 0,
        outstandingInterestPaise: calc.additionalInterestPaise || 0,
        totalPrincipalPaidPaise: 0,
        totalInterestPaidPaise: 0,
        netDisbursementPaise: calc.netDisbursementPaise,
        disbursementPaymentMethod: req.body.disbursementPaymentMethod || 'CASH',
        remarks: `Daily Collection [${calc.scheme}] account ${accountId}: ${remarks || ''}`,
        dailyCollectionDetails: {
          collectionAccountId: dcAccount._id,
          collectionAccountCode: accountId,
          scheme: calc.scheme,
          netDisbursementPaise: calc.netDisbursementPaise,
          dailyInstalmentPaise: calc.dailyInstalmentPaise,
          totalDurationDays: calc.totalDurationDays,
          overduePenaltyRate: effectivePenaltyRate,
          penaltyRatePercent: effectivePenaltyRate,
        },
      });

      await loan.save(session ? { session } : undefined);

      // Link loanId back to DailyCollectionAccount
      dcAccount.loanId = loan._id;
      await dcAccount.save(session ? { session } : undefined);

      // 3. Create initial ledger disbursement transaction
      const txn = new Transaction({
        transactionId: txnId,
        customerId: customer._id,
        loanId: loan._id,
        date: new Date(calc.startDate),
        type: CONSTANTS.TRANSACTION_TYPES.LOAN_DISBURSEMENT,
        principalDebitPaise: calc.grossPrincipalPaise,
        principalCreditPaise: 0,
        interestDebitPaise: 0,
        interestCreditPaise: 0,
        balancePrincipalPaise: calc.grossPrincipalPaise,
        balanceInterestPaise: 0,
        balanceTotalPaise: calc.grossPrincipalPaise,
        remarks: `Disbursed Daily Collection (${calc.scheme === 'UPFRONT_DEDUCTION' ? 'Scheme A' : 'Scheme B'}) ${accountId} to ${customer.name}. Net cash given: ₹${toRupees(calc.netDisbursementPaise)}`,
        referenceId: accountId,
      });

      await txn.save(session ? { session } : undefined);

      // 3b. Auto-Record Confirmed Upfront Interest Collection for Scheme A
      if (calc.scheme === 'UPFRONT_DEDUCTION' && calc.upfrontInterestPaise > 0) {
        dcAccount.upfrontReceiptNumber = dcUpfrontReceiptNum;
        loan.upfrontReceiptNumber = dcUpfrontReceiptNum;

        // Clean up any stale orphan collections sharing this idempotency key
        await Collection.deleteMany({
          idempotencyKey: { $in: [`UPFRONT-${accountId}`, `UPFRONT-${accountId}-${loan._id}`] },
          loanId: { $ne: loan._id },
        });

        const upfrontCollection = new Collection({
          collectionId: dcUpfrontColId,
          receiptNumber: dcUpfrontReceiptNum,
          loanId: loan._id,
          loanCode: loanId,
          customerId: customer._id,
          customerName: customer.name,
          paymentDate: new Date(calc.startDate),
          paymentMethod: req.body.disbursementPaymentMethod || 'CASH',
          totalAmountPaise: calc.upfrontInterestPaise,
          principalAllocationPaise: 0,
          interestAllocationPaise: calc.upfrontInterestPaise,
          penaltyAllocationPaise: 0,
          isUpfrontInterest: true,
          accountedInDisbursement: true,
          collectionType: 'UPFRONT_INTEREST',
          vattiType: 'DAILY_COLLECTION',
          previousOutstandingPrincipalPaise: calc.grossPrincipalPaise,
          previousOutstandingInterestPaise: calc.upfrontInterestPaise,
          remainingPrincipalPaise: calc.grossPrincipalPaise,
          remainingInterestPaise: 0,
          status: CONSTANTS.COLLECTION_STATUS.CONFIRMED,
          collectedBy: req.user ? req.user.username : 'system',
          remarks: 'Upfront interest deducted during disbursement',
          idempotencyKey: `UPFRONT-${accountId}-${loan._id}`,
        });

        await upfrontCollection.save(session ? { session } : undefined);
        loan.upfrontCollectionId = upfrontCollection._id;
        await dcAccount.save(session ? { session } : undefined);
        await loan.save(session ? { session } : undefined);

        const colTxn = new Transaction({
          transactionId: dcColTxnId,
          customerId: customer._id,
          loanId: loan._id,
          collectionId: upfrontCollection._id,
          date: new Date(calc.startDate),
          type: CONSTANTS.TRANSACTION_TYPES.COLLECTION,
          principalDebitPaise: 0,
          principalCreditPaise: 0,
          interestDebitPaise: 0,
          interestCreditPaise: calc.upfrontInterestPaise,
          penaltyDebitPaise: 0,
          penaltyCreditPaise: 0,
          balancePrincipalPaise: calc.grossPrincipalPaise,
          balanceInterestPaise: 0,
          balancePenaltyPaise: 0,
          balanceTotalPaise: calc.grossPrincipalPaise,
          remarks: `Collection [${dcUpfrontReceiptNum}]: Upfront interest deducted during disbursement for Daily Collection ${accountId}`,
          referenceId: dcUpfrontReceiptNum,
          performedBy: req.user ? req.user.username : 'system',
        });

        await colTxn.save(session ? { session } : undefined);
        customer.totalInterestPaidPaise = (customer.totalInterestPaidPaise || 0) + calc.upfrontInterestPaise;
      }

      // 4. Update Customer aggregates
      customer.activeLoansCount += 1;
      customer.totalLentPaise += calc.grossPrincipalPaise;
      customer.outstandingPrincipalPaise += calc.grossPrincipalPaise;
      await customer.save(session ? { session } : undefined);

      return { dcAccount, loan };
    });

    // Log Audit Event
    await logAuditEvent({
      action: 'DAILY_COLLECTION_ACCOUNT_CREATE',
      entityType: 'DAILY_COLLECTION_ACCOUNT',
      entityId: result.dcAccount.accountId,
      performedBy: req.user ? req.user.username : 'system',
      ipAddress: req.ip,
      newState: {
        accountId: result.dcAccount.accountId,
        scheme: result.dcAccount.scheme,
        grossPrincipalPaise: result.dcAccount.grossPrincipalPaise,
        netDisbursementPaise: result.dcAccount.netDisbursementPaise,
        dailyInstalmentPaise: result.dcAccount.dailyInstalmentPaise,
        totalDurationDays: result.dcAccount.totalDurationDays,
      },
      details: `Created Daily Collection account ${result.dcAccount.accountId} for ${customer.name}`,
    });

    invalidateDashboardCache();

    res.status(201).json({
      success: true,
      message: 'Daily Collection account created successfully.',
      account: result.dcAccount,
      loan: result.loan,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Create Legacy / Existing Daily Collection Account
 * Imports an existing historical Daily Collection account without injecting historical cash into today's Cash in Hand.
 */
const createLegacyDailyCollectionAccount = async (req, res, next) => {
  try {
    const {
      customerId,
      originalLoanDate,
      grossPrincipal,
      scheme = 'UPFRONT_DEDUCTION',
      totalDurationDays = 100,
      upfrontInterestRupees,
      upfrontInterestPercent,
      dailyInstalmentRupees,
      additionalInterestDays = 10,
      overduePenaltyRate,
      penaltyRatePercent,
      disbursementPaymentMethod = 'CASH',
      paymentMethod = 'CASH',
      importType = 'OPENING_BALANCE',
      paidInstalments = 0,
      totalCollectedRupees,
      lastPaidDate,
      penaltiesPaidRupees = 0,
      historicalPayments = [],
      historicalReference = '',
      remarks = '',
    } = req.body;

    // 1. Validation
    if (!customerId) {
      return res.status(400).json({ success: false, message: 'Borrower / Customer selection is required.' });
    }
    const customer = await Customer.findById(customerId);
    if (!customer) {
      return res.status(404).json({ success: false, message: 'Customer record not found.' });
    }
    if (customer.status === CONSTANTS.CUSTOMER_STATUS.INACTIVE) {
      return res.status(400).json({ success: false, message: 'Cannot add loan for an inactive customer.' });
    }

    if (!originalLoanDate) {
      return res.status(400).json({ success: false, message: 'Original loan date is required.' });
    }
    const origDate = new Date(originalLoanDate);
    if (isNaN(origDate.getTime())) {
      return res.status(400).json({ success: false, message: 'Invalid original loan date.' });
    }

    const grossPaise = toPaise(grossPrincipal);
    if (grossPaise <= 0) {
      return res.status(400).json({ success: false, message: 'Gross principal must be greater than zero.' });
    }

    const duration = Number(totalDurationDays) === 70 ? 70 : 100;
    const isSchemeB = scheme === 'EXTENDED_DAYS';

    // Penalty Rate Validation
    let userSpecifiedPenaltyRate = null;
    if (overduePenaltyRate !== undefined && overduePenaltyRate !== '') {
      const parsed = Number(overduePenaltyRate);
      if (isNaN(parsed) || parsed < 0) {
        return res.status(400).json({ success: false, message: 'Overdue Penalty Rate (% per day) must be non-negative.' });
      }
      userSpecifiedPenaltyRate = parsed;
    } else if (penaltyRatePercent !== undefined && penaltyRatePercent !== '') {
      const parsed = Number(penaltyRatePercent);
      if (isNaN(parsed) || parsed < 0) {
        return res.status(400).json({ success: false, message: 'Overdue Penalty Rate (% per day) must be non-negative.' });
      }
      userSpecifiedPenaltyRate = parsed;
    }

    // Calculation using existing engine
    let calc;
    if (isSchemeB) {
      calc = calculateDailyCollectionSchemeB({
        grossPrincipalPaise: grossPaise,
        additionalInterestDays: Number(additionalInterestDays || 10),
        startDate: origDate,
      });
    } else {
      const upfrontPaise = upfrontInterestRupees !== undefined && upfrontInterestRupees !== '' ? toPaise(upfrontInterestRupees) : undefined;
      calc = calculateDailyCollectionSchemeA({
        grossLoanAmountPaise: grossPaise,
        upfrontInterestPaise: upfrontPaise,
        upfrontInterestPercent: upfrontInterestPercent !== undefined && upfrontInterestPercent !== '' ? Number(upfrontInterestPercent) : undefined,
        startDate: origDate,
        totalDurationDays: duration,
      });
    }

    const effectivePenaltyRate = userSpecifiedPenaltyRate !== null
      ? userSpecifiedPenaltyRate
      : (calc.scheme === 'UPFRONT_DEDUCTION' ? (calc.upfrontInterestPercent || 10.0) : (calc.additionalInterestDays * 1 || 10.0));

    // Custom Daily Instalment if provided
    const dailyInstalmentPaise = dailyInstalmentRupees !== undefined && dailyInstalmentRupees !== ''
      ? toPaise(dailyInstalmentRupees)
      : calc.dailyInstalmentPaise;

    // Check Duplicate Legacy Account
    const duplicate = await DailyCollectionAccount.findOne({
      customerId: customer._id,
      isLegacyLoan: true,
      startDate: origDate,
      grossPrincipalPaise: grossPaise,
      status: { $in: ['ACTIVE', 'OVERDUE'] },
    });
    if (duplicate) {
      return res.status(400).json({
        success: false,
        message: `A legacy Daily Collection account (${duplicate.accountId}) already exists for ${customer.name} with gross principal ${formatINR(grossPaise)} dated ${originalLoanDate}.`,
      });
    }

    // Historical Payments processing
    let daysCompleted = 0;
    let totalCollectedPaise = 0;
    let effectiveLastPaidDate = lastPaidDate ? new Date(lastPaidDate) : null;
    let validHistoricalPayments = [];

    if (importType === 'DETAILED_PAYMENTS' && Array.isArray(historicalPayments) && historicalPayments.length > 0) {
      validHistoricalPayments = historicalPayments
        .filter((p) => p && (Number(p.amountRupees) > 0 || Number(p.amountPaise) > 0))
        .map((p, idx) => {
          const amtPaise = p.amountPaise ? Number(p.amountPaise) : toPaise(p.amountRupees);
          const pDate = p.paymentDate ? new Date(p.paymentDate) : new Date(origDate.getTime() + idx * 86400000);
          return {
            dayNumber: Number(p.dayNumber || (idx + 1)),
            paymentDate: isNaN(pDate.getTime()) ? new Date() : pDate,
            amountPaise: amtPaise,
            paymentMethod: p.paymentMethod || 'CASH',
            remarks: p.remarks || `Historical payment Day ${p.dayNumber || (idx + 1)}`,
          };
        });

      totalCollectedPaise = validHistoricalPayments.reduce((sum, p) => sum + p.amountPaise, 0);
      daysCompleted = validHistoricalPayments.length;
      if (validHistoricalPayments.length > 0) {
        const sortedDates = validHistoricalPayments.map((p) => p.paymentDate.getTime()).sort((a, b) => b - a);
        effectiveLastPaidDate = new Date(sortedDates[0]);
      }
    } else {
      // Option A: Opening Balance Import
      daysCompleted = Math.max(0, parseInt(paidInstalments, 10) || 0);
      totalCollectedPaise = totalCollectedRupees !== undefined && totalCollectedRupees !== ''
        ? toPaise(totalCollectedRupees)
        : (daysCompleted * dailyInstalmentPaise);
    }

    if (daysCompleted > duration) {
      return res.status(400).json({
        success: false,
        message: `Paid instalments (${daysCompleted}) cannot exceed total duration (${duration} days).`,
      });
    }

    if (totalCollectedPaise > calc.totalRepaymentPaise) {
      return res.status(400).json({
        success: false,
        message: `Total historical collections (₹${toRupees(totalCollectedPaise)}) cannot exceed total scheduled repayment (₹${toRupees(calc.totalRepaymentPaise)}).`,
      });
    }

    const outstandingPrincipalPaise = Math.max(0, grossPaise - totalCollectedPaise);
    const outstandingInterestPaise = isSchemeB
      ? Math.max(0, (calc.additionalInterestPaise || 0) - Math.max(0, totalCollectedPaise - grossPaise))
      : 0;
    const totalOutstandingPaise = outstandingPrincipalPaise + outstandingInterestPaise;
    const daysRemaining = Math.max(0, duration - daysCompleted);

    // Build 70/100 Day Schedule with historical paid state
    const todayKolkata = DateTime.now().setZone(CONSTANTS.DEFAULT_TIMEZONE).startOf('day');
    const origKolkata = DateTime.fromJSDate(origDate, { zone: CONSTANTS.DEFAULT_TIMEZONE }).startOf('day');
    const schedule = [];

    for (let dayNum = 1; dayNum <= duration; dayNum++) {
      const scheduledDay = origKolkata.plus({ days: dayNum - 1 });
      const isPastSchedule = scheduledDay < todayKolkata;
      const isPaid = dayNum <= daysCompleted;

      let status = 'UPCOMING';
      let collectedPaise = 0;
      let paymentDate = null;
      let pRemarks = '';

      if (isPaid) {
        status = 'PAID';
        const histItem = validHistoricalPayments.find((p) => p.dayNumber === dayNum);
        collectedPaise = histItem ? histItem.amountPaise : dailyInstalmentPaise;
        paymentDate = histItem ? histItem.paymentDate : (effectiveLastPaidDate || scheduledDay.toJSDate());
        pRemarks = 'Historical payment imported';
      } else if (isPastSchedule) {
        status = 'MISSED';
      }

      schedule.push({
        dayNumber: dayNum,
        scheduledDate: scheduledDay.toJSDate(),
        category: 'PRINCIPAL',
        expectedPaise: dailyInstalmentPaise,
        collectedPaise,
        status,
        paymentDate,
        remarks: pRemarks,
      });
    }

    // Extended days for Scheme B if applicable
    if (isSchemeB && calc.additionalInterestDays > 0) {
      for (let ext = 1; ext <= calc.additionalInterestDays; ext++) {
        const extDayNum = duration + ext;
        const scheduledDay = origKolkata.plus({ days: extDayNum - 1 });
        schedule.push({
          dayNumber: extDayNum,
          scheduledDate: scheduledDay.toJSDate(),
          category: 'INTEREST',
          expectedPaise: dailyInstalmentPaise,
          collectedPaise: 0,
          status: scheduledDay < todayKolkata ? 'MISSED' : 'UPCOMING',
          remarks: 'Scheme B Extended Interest Day',
        });
      }
    }

    // Determine account status
    const expectedCompletionDate = new Date(calc.expectedCompletionDate);
    const expectedCompKolkata = DateTime.fromJSDate(expectedCompletionDate, { zone: CONSTANTS.DEFAULT_TIMEZONE }).startOf('day');
    let accountStatus = 'ACTIVE';
    if (totalOutstandingPaise === 0) {
      accountStatus = 'COMPLETED';
    } else if (expectedCompKolkata < todayKolkata) {
      accountStatus = 'OVERDUE';
    }

    const daysMissed = schedule.filter((s) => s.status === 'MISSED').length;

    const accountId = await generateDailyCollectionAccountId();
    const loanId = await generateLoanId();
    const txnId = await generateTransactionId();

    const effectivePaymentMethod = disbursementPaymentMethod || paymentMethod || 'CASH';

    const result = await runInTransaction(async (session) => {
      // 1. Create DailyCollectionAccount
      const dcAccount = new DailyCollectionAccount({
        accountId,
        customerId: customer._id,
        customerCode: customer.customerId,
        customerName: customer.name,
        customerMobile: customer.mobileNumber,
        loanCode: loanId,
        scheme: calc.scheme,
        grossPrincipalPaise: grossPaise,
        upfrontInterestPaise: calc.upfrontInterestPaise || 0,
        upfrontInterestPercent: calc.upfrontInterestPercent || 0,
        netDisbursementPaise: calc.netDisbursementPaise,
        dailyInstalmentPaise,
        principalRepaymentDays: duration,
        additionalInterestDays: isSchemeB ? calc.additionalInterestDays : 0,
        totalDurationDays: calc.totalDurationDays,
        totalRepaymentPaise: calc.totalRepaymentPaise,
        totalCollectedPaise,
        principalCollectedPaise: Math.min(grossPaise, totalCollectedPaise),
        interestCollectedPaise: isSchemeB ? Math.max(0, totalCollectedPaise - grossPaise) : 0,
        outstandingPrincipalPaise,
        outstandingInterestPaise,
        totalOutstandingPaise,
        overduePenaltyRate: effectivePenaltyRate,
        penaltyRatePercent: effectivePenaltyRate,
        penaltyPaidPaise: toPaise(penaltiesPaidRupees || 0),
        startDate: origDate,
        expectedCompletionDate,
        actualCompletionDate: accountStatus === 'COMPLETED' ? (effectiveLastPaidDate || new Date()) : null,
        status: accountStatus,
        daysCompleted,
        daysMissed,
        daysRemaining,
        remarks: remarks || 'Existing / Legacy Daily Collection account opening balance',
        schedule,
        isLegacyLoan: true,
        legacyOpeningDate: new Date(),
        legacyPaidInstalments: daysCompleted,
        legacyTotalCollectedPaise: totalCollectedPaise,
        legacyLastPaidDate: effectiveLastPaidDate,
        legacyReference: historicalReference.trim(),
      });

      await dcAccount.save(session ? { session } : undefined);

      // 2. Create linked Loan record
      const loan = new Loan({
        loanId,
        customerId: customer._id,
        customerCode: customer.customerId,
        customerName: customer.name,
        customerMobile: customer.mobileNumber,
        vattiType: 'DAILY_COLLECTION',
        principalPaise: grossPaise,
        grossPrincipalPaise: grossPaise,
        originalPrincipalPaise: grossPaise,
        upfrontInterestPaise: 0,
        interestRatePercent: calc.scheme === 'UPFRONT_DEDUCTION' ? calc.upfrontInterestPercent : (calc.additionalInterestDays * 1),
        overduePenaltyRate: effectivePenaltyRate,
        penaltyRatePercent: effectivePenaltyRate,
        penaltyPaidPaise: toPaise(penaltiesPaidRupees || 0),
        startDate: origDate,
        dueDate: expectedCompletionDate,
        status: accountStatus === 'COMPLETED' ? CONSTANTS.LOAN_STATUS.SETTLED : (accountStatus === 'OVERDUE' ? CONSTANTS.LOAN_STATUS.OVERDUE : CONSTANTS.LOAN_STATUS.ACTIVE),
        calculationConfigSnapshot: {
          isLegacyLoan: true,
          scheme: calc.scheme,
          upfrontInterestPaise: calc.upfrontInterestPaise,
          additionalInterestDays: calc.additionalInterestDays,
          dailyInstalmentPaise,
          totalDurationDays: calc.totalDurationDays,
          overduePenaltyRate: effectivePenaltyRate,
          penaltyRatePercent: effectivePenaltyRate,
          paidInstalments: daysCompleted,
          totalCollectedRupees: toRupees(totalCollectedPaise),
          importedAt: new Date(),
        },
        outstandingPrincipalPaise,
        accruedInterestPaise: 0,
        outstandingInterestPaise,
        totalPrincipalPaidPaise: Math.min(grossPaise, totalCollectedPaise),
        totalInterestPaidPaise: isSchemeB ? Math.max(0, totalCollectedPaise - grossPaise) : 0,
        netDisbursementPaise: calc.netDisbursementPaise,
        disbursementPaymentMethod: effectivePaymentMethod,
        remarks: `Existing Daily Collection [${calc.scheme}] ${accountId}: ${remarks || ''}`,
        dailyCollectionDetails: {
          collectionAccountId: dcAccount._id,
          collectionAccountCode: accountId,
          scheme: calc.scheme,
          netDisbursementPaise: calc.netDisbursementPaise,
          dailyInstalmentPaise,
          totalDurationDays: calc.totalDurationDays,
          overduePenaltyRate: effectivePenaltyRate,
          penaltyRatePercent: effectivePenaltyRate,
        },
        isLegacyLoan: true,
        legacyOpeningDate: new Date(),
        originalLoanDate: origDate,
        legacyLastPaidThroughDate: effectiveLastPaidDate,
        legacyRenewalCount: 0,
        legacyHistoricalInterestPaise: calc.upfrontInterestPaise || 0,
        legacyHistoricalUpfrontInterestPaise: calc.upfrontInterestPaise || 0,
        legacyOriginalNetGivenPaise: calc.netDisbursementPaise,
        legacyImportRemarks: remarks || '',
        legacyReference: historicalReference.trim(),
      });

      await loan.save(session ? { session } : undefined);

      dcAccount.loanId = loan._id;
      await dcAccount.save(session ? { session } : undefined);

      // 3. Create LEGACY_LOAN_OPENING transaction for Customer Ledger
      const txn = new Transaction({
        transactionId: txnId,
        customerId: customer._id,
        loanId: loan._id,
        date: origDate,
        type: CONSTANTS.TRANSACTION_TYPES.LEGACY_LOAN_OPENING,
        principalDebitPaise: outstandingPrincipalPaise,
        principalCreditPaise: 0,
        interestDebitPaise: 0,
        interestCreditPaise: 0,
        penaltyDebitPaise: 0,
        penaltyCreditPaise: 0,
        balancePrincipalPaise: outstandingPrincipalPaise,
        balanceInterestPaise: 0,
        balancePenaltyPaise: 0,
        balanceTotalPaise: outstandingPrincipalPaise,
        referenceId: accountId,
        remarks: `Existing Daily Collection / Opening Balance (${accountId}, Original: ${formatINR(grossPaise)}, Paid: ${daysCompleted}/${duration} days, Collected: ${formatINR(totalCollectedPaise)})`,
        performedBy: req.user?.username || 'admin',
      });

      await txn.save(session ? { session } : undefined);

      // 4. If Detailed Historical Payments (Option B), create individual records marked as isLegacyPayment
      if (validHistoricalPayments.length > 0) {
        for (const p of validHistoricalPayments) {
          const pId = await generateDailyPaymentId();
          const paymentDoc = new DailyCollectionPayment({
            paymentId: pId,
            collectionAccountId: dcAccount._id,
            accountCode: accountId,
            customerId: customer._id,
            customerName: customer.name,
            dayNumber: p.dayNumber,
            scheduledDate: origKolkata.plus({ days: p.dayNumber - 1 }).toJSDate(),
            paymentDate: p.paymentDate,
            amountPaise: p.amountPaise,
            category: 'PRINCIPAL',
            principalAllocationPaise: p.amountPaise,
            interestAllocationPaise: 0,
            penaltyAllocationPaise: 0,
            paymentMethod: p.paymentMethod || 'CASH',
            idempotencyKey: `LEGACY-DCP-${accountId}-${p.dayNumber}`,
            status: 'CONFIRMED',
            isLegacyPayment: true,
            remarks: p.remarks || `Imported historical payment Day ${p.dayNumber}`,
            recordedBy: req.user?.username || 'admin',
          });
          await paymentDoc.save(session ? { session } : undefined);
        }
      }

      // 5. Update Customer Aggregates
      if (accountStatus !== 'COMPLETED') {
        customer.activeLoansCount = (customer.activeLoansCount || 0) + 1;
      }
      customer.totalLentPaise = (customer.totalLentPaise || 0) + grossPaise;
      customer.outstandingPrincipalPaise = (customer.outstandingPrincipalPaise || 0) + outstandingPrincipalPaise;
      customer.totalPrincipalPaidPaise = (customer.totalPrincipalPaidPaise || 0) + totalCollectedPaise;
      await customer.save(session ? { session } : undefined);

      return { dcAccount, loan };
    });

    // Invalidate dashboard & evaluate notifications
    invalidateDashboardCache();
    evaluateDueNotifications().catch((err) => console.error('Notification evaluation error after legacy DC import:', err));

    res.status(201).json({
      success: true,
      message: `Existing Daily Collection account ${result.dcAccount.accountId} imported successfully!`,
      account: result.dcAccount,
      loan: result.loan,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Get Daily Collection Accounts with search, filter, pagination
 */
const getDailyCollectionAccounts = async (req, res, next) => {
  try {
    const {
      search,
      scheme,
      status,
      customerId,
      page = 1,
      limit = 25,
      sortBy = 'createdAt',
      sortOrder = 'desc',
    } = req.query;

    const query = {};

    if (scheme) {
      query.scheme = scheme;
    }
    if (status) {
      query.status = status;
    }
    if (customerId) {
      query.customerId = customerId;
    }

    if (search && search.trim()) {
      const searchRegex = new RegExp(escapeRegex(search.trim()), 'i');
      query.$or = [
        { accountId: searchRegex },
        { customerName: searchRegex },
        { customerMobile: searchRegex },
        { customerCode: searchRegex },
      ];
    }

    const sort = { [sortBy]: sortOrder === 'asc' ? 1 : -1 };
    const skip = (parseInt(page, 10) - 1) * parseInt(limit, 10);
    const numLimit = parseInt(limit, 10);

    const [accounts, totalCount] = await Promise.all([
      DailyCollectionAccount.find(query)
        .select('-schedule') // Exclude heavy schedule in list view for performance
        .sort(sort)
        .skip(skip)
        .limit(numLimit)
        .lean(),
      DailyCollectionAccount.countDocuments(query),
    ]);

    const accountIds = accounts.map((a) => a._id);
    const confirmedPayments = accountIds.length > 0
      ? await DailyCollectionPayment.aggregate([
          { $match: { collectionAccountId: { $in: accountIds }, status: 'CONFIRMED' } },
          { $group: { _id: '$collectionAccountId', lastPaidDate: { $max: '$paymentDate' } } },
        ])
      : [];
    const lastPaidMap = new Map(confirmedPayments.map((p) => [String(p._id), p.lastPaidDate]));

    const accountsWithPenalty = accounts.map((acc) => {
      const penaltyRate = getDailyCollectionPenaltyRate(acc);
      const penaltyCalc = calculateDailyPenalty({
        grossPrincipalPaise: acc.grossPrincipalPaise,
        dailyRepaymentAmountPaise: acc.dailyInstalmentPaise,
        totalDurationDays: acc.totalDurationDays,
        upfrontInterestPaise: acc.upfrontInterestPaise,
        dueDate: acc.expectedCompletionDate,
        asOfDate: new Date(),
        isFullyRepaid: acc.status === 'COMPLETED' || acc.totalOutstandingPaise === 0,
        fullRepaymentDate: acc.actualCompletionDate,
        penaltyPaidPaise: acc.penaltyPaidPaise || 0,
        penaltyRatePercent: penaltyRate,
      });

      const outstandingInterestPaise = acc.scheme === 'EXTENDED_DAYS' ? (acc.outstandingInterestPaise || 0) : 0;
      const lastDuePaidDate = lastPaidMap.get(String(acc._id))
        || (acc.daysCompleted > 0 && acc.startDate
          ? getKolkataDate(acc.startDate).plus({ days: acc.daysCompleted - 1 }).toJSDate()
          : null);

      return {
        ...acc,
        overduePenaltyRate: penaltyRate,
        penaltyRatePercent: penaltyRate,
        grossPrincipalRupees: toRupees(acc.grossPrincipalPaise),
        netDisbursementRupees: toRupees(acc.netDisbursementPaise),
        dailyInstalmentRupees: toRupees(acc.dailyInstalmentPaise),
        totalCollectedRupees: toRupees(acc.totalCollectedPaise),
        outstandingPrincipalRupees: toRupees(acc.outstandingPrincipalPaise),
        outstandingInterestRupees: toRupees(outstandingInterestPaise),
        interestToBePaidRupees: toRupees(outstandingInterestPaise),
        totalOutstandingRupees: toRupees(acc.totalOutstandingPaise),
        lastDuePaidDate,
        progressPercent: acc.totalRepaymentPaise > 0
          ? Number(((acc.totalCollectedPaise / acc.totalRepaymentPaise) * 100).toFixed(1))
          : 0,
        penaltyBreakdown: {
          isPenaltyApplicable: true,
          overduePenaltyRate: penaltyRate,
          penaltyRatePercent: penaltyCalc.penaltyRatePercent,
          grossPrincipalRupees: toRupees(acc.grossPrincipalPaise),
          grossPrincipalPaise: acc.grossPrincipalPaise,
          dailyRepaymentAmountRupees: toRupees(penaltyCalc.dailyRepaymentAmountPaise),
          dailyPenaltyRupees: toRupees(penaltyCalc.dailyPenaltyPaise),
          overdueDays: penaltyCalc.overdueDays,
          cumulativePenaltyRupees: toRupees(penaltyCalc.cumulativePenaltyPaise),
          penaltyPaidRupees: toRupees(penaltyCalc.penaltyPaidPaise),
          penaltyOutstandingRupees: toRupees(penaltyCalc.penaltyOutstandingPaise),
          totalAmountToCloseRupees: toRupees(acc.totalOutstandingPaise + penaltyCalc.penaltyOutstandingPaise),
          dailyRepaymentAmountPaise: penaltyCalc.dailyRepaymentAmountPaise,
          dailyPenaltyPaise: penaltyCalc.dailyPenaltyPaise,
          cumulativePenaltyPaise: penaltyCalc.cumulativePenaltyPaise,
          penaltyPaidPaise: penaltyCalc.penaltyPaidPaise,
          penaltyOutstandingPaise: penaltyCalc.penaltyOutstandingPaise,
          totalAmountToClosePaise: acc.totalOutstandingPaise + penaltyCalc.penaltyOutstandingPaise,
        },
      };
    });

    res.json({
      success: true,
      accounts: accountsWithPenalty,
      pagination: {
        page: parseInt(page, 10),
        limit: numLimit,
        totalPages: Math.ceil(totalCount / numLimit),
        totalRecords: totalCount,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Get Daily Collection Account by ID or accountId (includes full schedule)
 */
const getDailyCollectionAccountById = async (req, res, next) => {
  try {
    const { id } = req.params;
    let account;
    if (id.startsWith('CPN-DC-')) {
      account = await DailyCollectionAccount.findOne({ accountId: id });
    } else {
      account = await DailyCollectionAccount.findById(id);
    }

    if (!account) {
      return res.status(404).json({ success: false, message: 'Daily Collection account not found.' });
    }

    // Also fetch all payments recorded for this account
    const payments = await DailyCollectionPayment.find({ collectionAccountId: account._id })
      .sort({ dayNumber: 1, paymentDate: 1 })
      .lean();

    // Calculate live daily penalty on gross principal if overdue
    const penaltyRate = getDailyCollectionPenaltyRate(account);
    const penaltyCalc = calculateDailyPenalty({
      grossPrincipalPaise: account.grossPrincipalPaise,
      dailyRepaymentAmountPaise: account.dailyInstalmentPaise,
      totalDurationDays: account.totalDurationDays,
      upfrontInterestPaise: account.upfrontInterestPaise,
      dueDate: account.expectedCompletionDate,
      asOfDate: new Date(),
      isFullyRepaid: account.status === 'COMPLETED' || account.totalOutstandingPaise === 0,
      fullRepaymentDate: account.actualCompletionDate,
      penaltyPaidPaise: account.penaltyPaidPaise || 0,
      penaltyRatePercent: penaltyRate,
    });

    // Build schedule list with overdue rows beyond scheduled duration if overdue
    const scheduleList = account.schedule.map((s) => ({
      ...s.toObject(),
      expectedRupees: toRupees(s.expectedPaise),
      collectedRupees: toRupees(s.collectedPaise),
    }));

    if (penaltyCalc.overdueDays > 0) {
      const completionDate = getKolkataDate(account.expectedCompletionDate);
      let remainingPaidPenalty = account.penaltyPaidPaise || 0;
      for (let i = 1; i <= penaltyCalc.overdueDays; i++) {
        const overdueDayNum = account.totalDurationDays + i;
        const scheduledDate = completionDate.plus({ days: i }).toJSDate();
        let status = 'MISSED';
        let collectedPaise = 0;
        if (remainingPaidPenalty >= penaltyCalc.dailyPenaltyPaise) {
          status = 'PAID';
          collectedPaise = penaltyCalc.dailyPenaltyPaise;
          remainingPaidPenalty -= penaltyCalc.dailyPenaltyPaise;
        } else if (remainingPaidPenalty > 0) {
          status = 'PARTIAL';
          collectedPaise = remainingPaidPenalty;
          remainingPaidPenalty = 0;
        }
        scheduleList.push({
          dayNumber: overdueDayNum,
          scheduledDate,
          category: 'PENALTY',
          expectedPaise: penaltyCalc.dailyPenaltyPaise,
          expectedRupees: toRupees(penaltyCalc.dailyPenaltyPaise),
          collectedPaise,
          collectedRupees: toRupees(collectedPaise),
          status,
          remarks: `Overdue Penalty Day ${i} (Due per day: Interest ÷ ${account.totalDurationDays || 100} days)`,
        });
      }
    }

    const penaltyBreakdown = {
      isPenaltyApplicable: true,
      overduePenaltyRate: penaltyRate,
      penaltyRatePercent: penaltyCalc.penaltyRatePercent,
      grossPrincipalRupees: toRupees(account.grossPrincipalPaise),
      grossPrincipalPaise: account.grossPrincipalPaise,
      dailyRepaymentAmountRupees: toRupees(penaltyCalc.dailyRepaymentAmountPaise),
      dailyPenaltyRupees: toRupees(penaltyCalc.dailyPenaltyPaise),
      overdueDays: penaltyCalc.overdueDays,
      cumulativePenaltyRupees: toRupees(penaltyCalc.cumulativePenaltyPaise),
      penaltyPaidRupees: toRupees(penaltyCalc.penaltyPaidPaise),
      penaltyOutstandingRupees: toRupees(penaltyCalc.penaltyOutstandingPaise),
      totalAmountToCloseRupees: toRupees(account.totalOutstandingPaise + penaltyCalc.penaltyOutstandingPaise),
      dailyRepaymentAmountPaise: penaltyCalc.dailyRepaymentAmountPaise,
      dailyPenaltyPaise: penaltyCalc.dailyPenaltyPaise,
      cumulativePenaltyPaise: penaltyCalc.cumulativePenaltyPaise,
      penaltyPaidPaise: penaltyCalc.penaltyPaidPaise,
      penaltyOutstandingPaise: penaltyCalc.penaltyOutstandingPaise,
      totalAmountToClosePaise: account.totalOutstandingPaise + penaltyCalc.penaltyOutstandingPaise,
    };

    const lastDuePaidDate = resolveDailyCollectionLastDuePaidDate(account, payments);
    const effectiveOutstandingInterestPaise = account.scheme === 'EXTENDED_DAYS' ? (account.outstandingInterestPaise || 0) : 0;

    res.json({
      success: true,
      account: {
        ...account.toObject(),
        grossPrincipalRupees: toRupees(account.grossPrincipalPaise),
        netDisbursementRupees: toRupees(account.netDisbursementPaise),
        upfrontInterestRupees: toRupees(account.upfrontInterestPaise),
        additionalInterestRupees: toRupees(account.outstandingInterestPaise + account.interestCollectedPaise),
        dailyInstalmentRupees: toRupees(account.dailyInstalmentPaise),
        totalRepaymentRupees: toRupees(account.totalRepaymentPaise),
        totalCollectedRupees: toRupees(account.totalCollectedPaise),
        principalCollectedRupees: toRupees(account.principalCollectedPaise),
        interestCollectedRupees: toRupees(account.interestCollectedPaise),
        outstandingPrincipalRupees: toRupees(account.outstandingPrincipalPaise),
        outstandingInterestRupees: toRupees(effectiveOutstandingInterestPaise),
        interestToBePaidRupees: toRupees(effectiveOutstandingInterestPaise),
        totalOutstandingRupees: toRupees(account.totalOutstandingPaise),
        lastDuePaidDate,
        penaltyBreakdown,
        schedule: scheduleList,
        payments: payments.map((p) => ({
          ...p,
          amountRupees: toRupees(p.amountPaise),
          principalAllocationRupees: toRupees(p.principalAllocationPaise || 0),
          interestAllocationRupees: toRupees(p.interestAllocationPaise || 0),
          penaltyAllocationRupees: toRupees(p.penaltyAllocationPaise || 0),
        })),
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Update / Edit Daily Collection Account details
 */
const updateDailyCollectionAccount = async (req, res, next) => {
  try {
    const account = await DailyCollectionAccount.findById(req.params.id);
    if (!account) {
      return res.status(404).json({ success: false, message: 'Daily Collection account not found.' });
    }

    if (account.status === 'CANCELLED' || account.status === 'REVERSED') {
      return res.status(400).json({ success: false, message: 'Cannot edit cancelled or reversed accounts.' });
    }

    const previousState = account.toObject();

    const {
      customerId,
      startDate,
      expectedCompletionDate,
      grossPrincipal,
      upfrontInterest,
      dailyInstalment,
      overduePenaltyRate,
      remarks,
      status,
    } = req.body;

    // 1. Customer change
    let oldCustomer = null;
    let newCustomer = null;
    if (customerId && customerId.toString() !== account.customerId.toString()) {
      newCustomer = await Customer.findById(customerId);
      if (!newCustomer) {
        return res.status(404).json({ success: false, message: 'New customer not found.' });
      }
      oldCustomer = await Customer.findById(account.customerId);
      if (oldCustomer) {
        oldCustomer.activeLoansCount = Math.max(0, (oldCustomer.activeLoansCount || 1) - 1);
        oldCustomer.totalLentPaise = Math.max(0, (oldCustomer.totalLentPaise || 0) - account.grossPrincipalPaise);
        oldCustomer.outstandingPrincipalPaise = Math.max(0, (oldCustomer.outstandingPrincipalPaise || 0) - account.outstandingPrincipalPaise);
        await oldCustomer.save();
      }
      newCustomer.activeLoansCount = (newCustomer.activeLoansCount || 0) + 1;
      newCustomer.totalLentPaise = (newCustomer.totalLentPaise || 0) + account.grossPrincipalPaise;
      newCustomer.outstandingPrincipalPaise = (newCustomer.outstandingPrincipalPaise || 0) + account.outstandingPrincipalPaise;
      await newCustomer.save();

      account.customerId = newCustomer._id;
      account.customerCode = newCustomer.customerId;
      account.customerName = newCustomer.name;
      account.customerMobile = newCustomer.mobileNumber;

      // Update associated payments
      await DailyCollectionPayment.updateMany(
        { collectionAccountId: account._id },
        { customerId: newCustomer._id, customerCode: newCustomer.customerId, customerName: newCustomer.name }
      );
    }

    // 2. Gross Principal
    let principalDiff = 0;
    if (grossPrincipal !== undefined && grossPrincipal !== '' && !isNaN(grossPrincipal)) {
      const newGrossPaise = toPaise(grossPrincipal);
      if (newGrossPaise <= 0) {
        return res.status(400).json({ success: false, message: 'Gross principal must be greater than zero.' });
      }
      principalDiff = newGrossPaise - account.grossPrincipalPaise;
      account.grossPrincipalPaise = newGrossPaise;
      account.totalRepaymentPaise = newGrossPaise;
      account.outstandingPrincipalPaise = Math.max(0, newGrossPaise - (account.principalCollectedPaise || 0));

      const targetCust = newCustomer || (await Customer.findById(account.customerId));
      if (targetCust) {
        targetCust.totalLentPaise = Math.max(0, (targetCust.totalLentPaise || 0) + principalDiff);
        targetCust.outstandingPrincipalPaise = Math.max(0, (targetCust.outstandingPrincipalPaise || 0) + principalDiff);
        await targetCust.save();
      }
    }

    // 3. Upfront Interest
    if (upfrontInterest !== undefined && upfrontInterest !== '' && !isNaN(upfrontInterest)) {
      const newUpfrontPaise = toPaise(upfrontInterest);
      account.upfrontInterestPaise = newUpfrontPaise;
      account.upfrontInterestPercent = account.grossPrincipalPaise > 0
        ? Number(((newUpfrontPaise / account.grossPrincipalPaise) * 100).toFixed(2))
        : 0;
      account.netDisbursementPaise = Math.max(0, account.grossPrincipalPaise - newUpfrontPaise);

      // Update linked upfront collection if exists
      const upfrontCol = await Collection.findOne({
        $or: [
          { loanCode: account.accountId, isUpfrontInterest: true },
          ...(account.loanId ? [{ loanId: account.loanId, isUpfrontInterest: true }] : []),
        ],
      });
      if (upfrontCol) {
        upfrontCol.totalAmountPaise = newUpfrontPaise;
        upfrontCol.interestAllocationPaise = newUpfrontPaise;
        await upfrontCol.save();
      }
    } else if (principalDiff !== 0) {
      account.netDisbursementPaise = Math.max(0, account.grossPrincipalPaise - (account.upfrontInterestPaise || 0));
    }

    // 4. Daily Instalment
    if (dailyInstalment !== undefined && dailyInstalment !== '' && !isNaN(dailyInstalment)) {
      account.dailyInstalmentPaise = toPaise(dailyInstalment);
    } else if (principalDiff !== 0 && account.totalDurationDays > 0) {
      account.dailyInstalmentPaise = Math.floor(account.grossPrincipalPaise / account.totalDurationDays);
    }

    // 5. Overdue Penalty Rate
    if (overduePenaltyRate !== undefined && overduePenaltyRate !== '' && !isNaN(overduePenaltyRate)) {
      const rateNum = Number(overduePenaltyRate);
      account.overduePenaltyRate = rateNum;
      account.penaltyRatePercent = rateNum;
    }

    // 6. Start Date & Rescheduling
    if (startDate) {
      const newStart = getKolkataDate(startDate);
      account.startDate = newStart.toJSDate();
      const duration = account.totalDurationDays || 100;
      account.expectedCompletionDate = newStart.plus({ days: duration - 1 }).toJSDate();

      // Update scheduledDate on uncollected items
      if (Array.isArray(account.schedule)) {
        account.schedule.forEach((item) => {
          if (item.category === 'PRINCIPAL') {
            item.scheduledDate = newStart.plus({ days: item.dayNumber - 1 }).toJSDate();
          }
        });
      }
    }

    if (expectedCompletionDate) {
      account.expectedCompletionDate = new Date(expectedCompletionDate);
    }

    // 7. Update expectedPaise on schedule items if dailyInstalment or principal changed
    if ((dailyInstalment !== undefined || principalDiff !== 0) && Array.isArray(account.schedule)) {
      let principalRunning = 0;
      const duration = account.totalDurationDays || 100;
      account.schedule.forEach((item) => {
        if (item.category === 'PRINCIPAL') {
          if (item.dayNumber === duration) {
            item.expectedPaise = Math.max(0, account.grossPrincipalPaise - principalRunning);
          } else {
            item.expectedPaise = account.dailyInstalmentPaise;
            principalRunning += account.dailyInstalmentPaise;
          }
        }
      });
    }

    // 8. Remarks & Status
    if (remarks !== undefined) account.remarks = remarks.trim();
    if (status && ['ACTIVE', 'SETTLED', 'OVERDUE', 'CLOSED'].includes(status)) {
      account.status = status;
    }

    await account.save();

    // 9. Sync linked Loan document if exists
    if (account.loanId) {
      const linkedLoan = await Loan.findById(account.loanId);
      if (linkedLoan) {
        if (customerId && newCustomer) {
          linkedLoan.customerId = newCustomer._id;
          linkedLoan.customerCode = newCustomer.customerId;
          linkedLoan.customerName = newCustomer.name;
          linkedLoan.customerMobile = newCustomer.mobileNumber;
        }
        if (startDate) linkedLoan.startDate = account.startDate;
        if (account.expectedCompletionDate) linkedLoan.dueDate = account.expectedCompletionDate;
        linkedLoan.principalPaise = account.grossPrincipalPaise;
        linkedLoan.grossPrincipalPaise = account.grossPrincipalPaise;
        linkedLoan.upfrontInterestPaise = account.upfrontInterestPaise;
        linkedLoan.netDisbursementPaise = account.netDisbursementPaise;
        linkedLoan.dailyInstalmentPaise = account.dailyInstalmentPaise;
        linkedLoan.outstandingPrincipalPaise = account.outstandingPrincipalPaise;
        linkedLoan.overduePenaltyRate = account.overduePenaltyRate;
        linkedLoan.penaltyRatePercent = account.penaltyRatePercent;
        if (remarks !== undefined) linkedLoan.remarks = account.remarks;
        await linkedLoan.save();
      }
    }

    invalidateDashboardCache();

    await logAuditEvent({
      action: 'UPDATE_DAILY_COLLECTION_ACCOUNT',
      entityType: 'DAILY_COLLECTION_ACCOUNT',
      entityId: account.accountId,
      performedBy: req.user?.username || 'admin',
      ipAddress: req.ip,
      previousState,
      newState: account.toObject(),
      details: `Updated Daily Collection account ${account.accountId} for ${account.customerName}`,
    });

    res.json({
      success: true,
      message: 'Daily Collection account updated successfully.',
      account,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Record Daily Payment
 */
const recordDailyCollectionPayment = async (req, res, next) => {
  try {
    const { id } = req.params;
    const {
      dayNumber,
      paymentDate = new Date(),
      amountRupees,
      paymentMethod = 'CASH',
      status = 'PAID', // PAID, PARTIAL, MISSED
      remarks = '',
      idempotencyKey,
    } = req.body;

    if (!dayNumber || dayNumber < 1) {
      return res.status(400).json({ success: false, message: 'Valid day number is required.' });
    }

    // Check idempotency if provided
    if (idempotencyKey) {
      const existing = await DailyCollectionPayment.findOne({ idempotencyKey });
      if (existing) {
        return res.json({
          success: true,
          message: 'Payment already processed (Idempotency matched)',
          payment: existing,
        });
      }
    }

    const account = await DailyCollectionAccount.findById(id);
    if (!account) {
      return res.status(404).json({ success: false, message: 'Daily Collection account not found.' });
    }

    let scheduleItem = account.schedule.find((s) => s.dayNumber === Number(dayNumber));
    const isPenaltyDay = Number(dayNumber) > account.totalDurationDays || scheduleItem?.category === 'PENALTY';
    let scheduledDate = new Date();

    if (scheduleItem && scheduleItem.status === 'PAID') {
      return res.status(400).json({ success: false, message: `Day ${dayNumber} is already fully paid.` });
    }

    if (!scheduleItem) {
      if (Number(dayNumber) > account.totalDurationDays) {
        // Overdue penalty payment day
        const completionDate = getKolkataDate(account.expectedCompletionDate);
        const overdueIndex = Number(dayNumber) - account.totalDurationDays;
        scheduledDate = completionDate.plus({ days: overdueIndex }).toJSDate();
      } else {
        return res.status(400).json({ success: false, message: `Day ${dayNumber} not found in account schedule.` });
      }
    } else {
      scheduledDate = scheduleItem.scheduledDate;
    }

    const amountPaise = status === 'MISSED' ? 0 : toPaise(amountRupees);
    if (status !== 'MISSED' && amountPaise <= 0) {
      return res.status(400).json({ success: false, message: 'Payment amount must be greater than zero.' });
    }

    // Calculate live penalty status
    const penaltyRate = getDailyCollectionPenaltyRate(account);
    const penaltyCalc = calculateDailyPenalty({
      grossPrincipalPaise: account.grossPrincipalPaise,
      dailyRepaymentAmountPaise: account.dailyInstalmentPaise,
      totalDurationDays: account.totalDurationDays,
      upfrontInterestPaise: account.upfrontInterestPaise,
      dueDate: account.expectedCompletionDate,
      asOfDate: paymentDate ? new Date(paymentDate) : new Date(),
      isFullyRepaid: false,
      penaltyPaidPaise: account.penaltyPaidPaise || 0,
      penaltyRatePercent: penaltyRate,
    });

    if (isPenaltyDay && penaltyCalc.penaltyOutstandingPaise > 0 && amountPaise > penaltyCalc.penaltyOutstandingPaise) {
      return res.status(400).json({
        success: false,
        message: `Penalty payment amount (₹${toRupees(amountPaise)}) exceeds current outstanding penalty (₹${toRupees(penaltyCalc.penaltyOutstandingPaise)}).`,
      });
    }

    // Allocation logic based on day category:
    // Days 1-100 (and Scheme A): PRINCIPAL
    // Days 101+ (Scheme B): INTEREST
    // Overdue Days (Day D+1+): PENALTY
    let principalAllocationPaise = 0;
    let interestAllocationPaise = 0;
    let penaltyAllocationPaise = 0;
    if (isPenaltyDay) {
      penaltyAllocationPaise = amountPaise;
    } else if (scheduleItem.category === 'PRINCIPAL') {
      principalAllocationPaise = amountPaise;
    } else {
      interestAllocationPaise = amountPaise;
    }

    const paymentId = await generateDailyPaymentId();
    const txnId = await generateTransactionId();

    const result = await runInTransaction(async (session) => {
      // 1. Create Payment record
      const payment = new DailyCollectionPayment({
        paymentId,
        collectionAccountId: account._id,
        accountCode: account.accountId,
        customerId: account.customerId,
        customerName: account.customerName,
        dayNumber: Number(dayNumber),
        scheduledDate,
        paymentDate: new Date(paymentDate),
        amountPaise,
        category: isPenaltyDay ? 'PENALTY' : scheduleItem.category,
        principalAllocationPaise,
        interestAllocationPaise,
        penaltyAllocationPaise,
        paymentMethod,
        idempotencyKey: idempotencyKey || undefined,
        status: 'CONFIRMED',
        remarks,
        recordedBy: req.user ? req.user.username : 'cpnraja',
      });

      await payment.save(session ? { session } : undefined);

      // 2. Update schedule item or push overdue penalty schedule item
      if (scheduleItem) {
        scheduleItem.collectedPaise = amountPaise;
        scheduleItem.paymentDate = status === 'MISSED' ? undefined : new Date(paymentDate);
        scheduleItem.paymentId = payment.paymentId;
        scheduleItem.remarks = remarks;

        if (status === 'MISSED') {
          scheduleItem.status = 'MISSED';
        } else if (amountPaise >= scheduleItem.expectedPaise) {
          scheduleItem.status = 'PAID';
        } else {
          scheduleItem.status = 'PARTIAL';
        }
      } else if (isPenaltyDay) {
        account.penaltyPaidPaise = (account.penaltyPaidPaise || 0) + penaltyAllocationPaise;
        const expectedPenaltyPaise = penaltyCalc.dailyPenaltyPaise;
        account.schedule.push({
          dayNumber: Number(dayNumber),
          scheduledDate,
          category: 'PENALTY',
          expectedPaise: expectedPenaltyPaise,
          collectedPaise: amountPaise,
          status: status === 'MISSED' ? 'MISSED' : (amountPaise >= expectedPenaltyPaise ? 'PAID' : 'PARTIAL'),
          paymentDate: status === 'MISSED' ? undefined : new Date(paymentDate),
          paymentId: payment.paymentId,
          remarks: remarks || `Overdue Penalty Day ${Number(dayNumber) - account.totalDurationDays} (${penaltyRate}%)`,
        });
      }

      // 3. Recalculate account totals
      let totalCollected = 0;
      let principalCollected = 0;
      let interestCollected = 0;
      let completedCount = 0;
      let missedCount = 0;

      for (const item of account.schedule) {
        totalCollected += item.collectedPaise || 0;
        if (item.category === 'PRINCIPAL') {
          principalCollected += item.collectedPaise || 0;
        } else {
          interestCollected += item.collectedPaise || 0;
        }

        if (item.status === 'PAID') {
          completedCount += 1;
        } else if (item.status === 'MISSED') {
          missedCount += 1;
        }
      }

      account.totalCollectedPaise = totalCollected;
      account.principalCollectedPaise = principalCollected;
      account.interestCollectedPaise = interestCollected;
      account.outstandingPrincipalPaise = Math.max(0, account.grossPrincipalPaise - principalCollected);
      
      const totalAdditionalInterest = account.scheme === 'EXTENDED_DAYS' ? (account.additionalInterestDays * account.dailyInstalmentPaise) : 0;
      account.outstandingInterestPaise = Math.max(0, totalAdditionalInterest - interestCollected);
      account.totalOutstandingPaise = account.outstandingPrincipalPaise + account.outstandingInterestPaise;

      account.daysCompleted = completedCount;
      account.daysMissed = missedCount;
      account.daysRemaining = Math.max(0, account.totalDurationDays - completedCount);

      // Remaining live penalty after this payment is applied
      const livePenaltyRemaining = isPenaltyDay
        ? Math.max(0, penaltyCalc.penaltyOutstandingPaise - penaltyAllocationPaise)
        : penaltyCalc.penaltyOutstandingPaise;

      const totalRemainingToClosePaise = account.totalOutstandingPaise + livePenaltyRemaining;

      if (totalRemainingToClosePaise === 0 && completedCount >= account.totalDurationDays) {
        account.status = 'COMPLETED';
        account.actualCompletionDate = new Date();
      } else {
        // Check if overdue
        const today = DateTime.now().setZone(CONSTANTS.DEFAULT_TIMEZONE).startOf('day');
        const completionDate = DateTime.fromJSDate(account.expectedCompletionDate).setZone(CONSTANTS.DEFAULT_TIMEZONE).startOf('day');
        if (today > completionDate || missedCount > 0 || livePenaltyRemaining > 0) {
          account.status = 'OVERDUE';
        } else {
          account.status = 'ACTIVE';
        }
      }

      await account.save(session ? { session } : undefined);

      // 4. Update linked Loan & Customer if payment > 0
      if (amountPaise > 0 && account.loanId) {
        const loan = await Loan.findById(account.loanId);
        if (loan) {
          loan.outstandingPrincipalPaise = account.outstandingPrincipalPaise;
          loan.outstandingInterestPaise = account.outstandingInterestPaise;
          loan.accruedInterestPaise = 0;
          loan.totalPrincipalPaidPaise += principalAllocationPaise;
          loan.totalInterestPaidPaise += interestAllocationPaise;
          if (penaltyAllocationPaise > 0) {
            loan.penaltyPaidPaise = (loan.penaltyPaidPaise || 0) + penaltyAllocationPaise;
            loan.penaltyOutstandingPaise = Math.max(0, (loan.penaltyOutstandingPaise || 0) - penaltyAllocationPaise);
          }

          if (totalRemainingToClosePaise === 0) {
            loan.status = CONSTANTS.LOAN_STATUS.SETTLED;
            loan.settledDate = new Date();
          } else {
            loan.status = CONSTANTS.LOAN_STATUS.ACTIVE;
          }
          await loan.save(session ? { session } : undefined);

          // Ledger Transaction
          const txn = new Transaction({
            transactionId: txnId,
            customerId: account.customerId,
            loanId: loan._id,
            date: new Date(paymentDate),
            type: CONSTANTS.TRANSACTION_TYPES.COLLECTION,
            principalDebitPaise: 0,
            principalCreditPaise: principalAllocationPaise,
            interestDebitPaise: 0,
            interestCreditPaise: interestAllocationPaise,
            penaltyDebitPaise: 0,
            penaltyCreditPaise: penaltyAllocationPaise,
            balancePrincipalPaise: loan.outstandingPrincipalPaise,
            balanceInterestPaise: loan.outstandingInterestPaise,
            balancePenaltyPaise: loan.penaltyOutstandingPaise || 0,
            balanceTotalPaise: loan.outstandingPrincipalPaise + loan.outstandingInterestPaise + (loan.penaltyOutstandingPaise || 0),
            remarks: isPenaltyDay
              ? `Daily Collection Day ${dayNumber} (PENALTY): ${paymentMethod} received for ${account.accountId}`
              : `Daily Collection Day ${dayNumber} (${scheduleItem.category}): ${paymentMethod} received for ${account.accountId}`,
            referenceId: payment.paymentId,
          });
          await txn.save(session ? { session } : undefined);
        }

        const customer = await Customer.findById(account.customerId);
        if (customer) {
          customer.totalRepaidPaise += amountPaise;
          customer.outstandingPrincipalPaise = Math.max(0, customer.outstandingPrincipalPaise - principalAllocationPaise);
          if (account.totalOutstandingPaise === 0) {
            customer.activeLoansCount = Math.max(0, customer.activeLoansCount - 1);
            customer.settledLoansCount += 1;
          }
          await customer.save(session ? { session } : undefined);
        }
      }

      return { payment, account };
    });

    // Audit log
    await logAuditEvent({
      action: 'DAILY_COLLECTION_PAYMENT_RECORD',
      entityType: 'DAILY_COLLECTION_PAYMENT',
      entityId: result.payment.paymentId,
      performedBy: req.user ? req.user.username : 'cpnraja',
      ipAddress: req.ip,
      newState: {
        paymentId: result.payment.paymentId,
        accountId: account.accountId,
        dayNumber,
        amountPaise,
        status,
      },
      details: `Recorded Day ${dayNumber} collection of ₹${toRupees(amountPaise)} for ${account.accountId}`,
    });

    invalidateDashboardCache();

    res.status(201).json({
      success: true,
      message: `Day ${dayNumber} recorded successfully.`,
      payment: result.payment,
      account: result.account,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Reverse Daily Payment
 */
const reverseDailyCollectionPayment = async (req, res, next) => {
  try {
    const { id, paymentId } = req.params;
    const { reason = 'Correction / Reversal' } = req.body;

    const account = await DailyCollectionAccount.findById(id);
    if (!account) {
      return res.status(404).json({ success: false, message: 'Daily Collection account not found.' });
    }

    const payment = await DailyCollectionPayment.findOne({
      collectionAccountId: account._id,
      paymentId,
      status: 'CONFIRMED',
    });

    if (!payment) {
      return res.status(404).json({ success: false, message: 'Confirmed payment record not found.' });
    }

    const txnId = await generateTransactionId();

    const result = await runInTransaction(async (session) => {
      // 1. Mark payment REVERSED
      payment.status = 'REVERSED';
      payment.reversedAt = new Date();
      payment.reversalReason = reason;
      await payment.save(session ? { session } : undefined);

      // 2. Revert schedule item
      const scheduleItem = account.schedule.find((s) => s.dayNumber === payment.dayNumber);
      if (scheduleItem) {
        scheduleItem.status = 'UPCOMING';
        scheduleItem.collectedPaise = 0;
        scheduleItem.paymentDate = undefined;
        scheduleItem.paymentId = undefined;
        scheduleItem.remarks = `Payment ${payment.paymentId} reversed: ${reason}`;
      }

      // 3. Recalculate account totals
      let totalCollected = 0;
      let principalCollected = 0;
      let interestCollected = 0;
      let completedCount = 0;
      let missedCount = 0;

      for (const item of account.schedule) {
        totalCollected += item.collectedPaise || 0;
        if (item.category === 'PRINCIPAL') {
          principalCollected += item.collectedPaise || 0;
        } else {
          interestCollected += item.collectedPaise || 0;
        }

        if (item.status === 'PAID') {
          completedCount += 1;
        } else if (item.status === 'MISSED') {
          missedCount += 1;
        }
      }

      account.totalCollectedPaise = totalCollected;
      account.principalCollectedPaise = principalCollected;
      account.interestCollectedPaise = interestCollected;
      account.outstandingPrincipalPaise = Math.max(0, account.grossPrincipalPaise - principalCollected);

      const totalAdditionalInterest = account.scheme === 'EXTENDED_DAYS' ? (account.additionalInterestDays * account.dailyInstalmentPaise) : 0;
      account.outstandingInterestPaise = Math.max(0, totalAdditionalInterest - interestCollected);
      account.totalOutstandingPaise = account.outstandingPrincipalPaise + account.outstandingInterestPaise;

      if (payment.penaltyAllocationPaise > 0) {
        account.penaltyPaidPaise = Math.max(0, (account.penaltyPaidPaise || 0) - payment.penaltyAllocationPaise);
      }

      account.daysCompleted = completedCount;
      account.daysMissed = missedCount;
      account.daysRemaining = Math.max(0, account.totalDurationDays - completedCount);
      account.status = (missedCount > 0 || (payment.dayNumber > account.totalDurationDays)) ? 'OVERDUE' : 'ACTIVE';
      account.actualCompletionDate = undefined;

      await account.save(session ? { session } : undefined);

      // 4. Update linked Loan & Customer
      if (payment.amountPaise > 0 && account.loanId) {
        const loan = await Loan.findById(account.loanId);
        if (loan) {
          loan.outstandingPrincipalPaise = account.outstandingPrincipalPaise;
          loan.outstandingInterestPaise = account.outstandingInterestPaise;
          loan.accruedInterestPaise = 0;
          loan.totalPrincipalPaidPaise = Math.max(0, loan.totalPrincipalPaidPaise - payment.principalAllocationPaise);
          loan.totalInterestPaidPaise = Math.max(0, loan.totalInterestPaidPaise - payment.interestAllocationPaise);
          if (payment.penaltyAllocationPaise > 0) {
            loan.penaltyPaidPaise = Math.max(0, (loan.penaltyPaidPaise || 0) - payment.penaltyAllocationPaise);
            loan.penaltyOutstandingPaise = (loan.penaltyOutstandingPaise || 0) + payment.penaltyAllocationPaise;
          }
          loan.status = CONSTANTS.LOAN_STATUS.ACTIVE;
          loan.settledDate = undefined;
          await loan.save(session ? { session } : undefined);

          // Reversal transaction
          const txn = new Transaction({
            transactionId: txnId,
            customerId: account.customerId,
            loanId: loan._id,
            date: new Date(),
            type: CONSTANTS.TRANSACTION_TYPES.REVERSAL,
            principalDebitPaise: payment.principalAllocationPaise,
            principalCreditPaise: 0,
            interestDebitPaise: payment.interestAllocationPaise,
            interestCreditPaise: 0,
            penaltyDebitPaise: payment.penaltyAllocationPaise || 0,
            penaltyCreditPaise: 0,
            balancePrincipalPaise: loan.outstandingPrincipalPaise,
            balanceInterestPaise: loan.outstandingInterestPaise,
            balancePenaltyPaise: loan.penaltyOutstandingPaise || 0,
            balanceTotalPaise: loan.outstandingPrincipalPaise + loan.outstandingInterestPaise + (loan.penaltyOutstandingPaise || 0),
            remarks: `Reversal of Day ${payment.dayNumber} collection ${payment.paymentId}: ${reason}`,
            referenceId: payment.paymentId,
          });
          await txn.save(session ? { session } : undefined);
        }

        const customer = await Customer.findById(account.customerId);
        if (customer) {
          customer.totalRepaidPaise = Math.max(0, customer.totalRepaidPaise - payment.amountPaise);
          customer.outstandingPrincipalPaise += payment.principalAllocationPaise;
          await customer.save(session ? { session } : undefined);
        }
      }

      return { payment, account };
    });

    // Audit log
    await logAuditEvent({
      action: 'DAILY_COLLECTION_PAYMENT_REVERSE',
      entityType: 'DAILY_COLLECTION_PAYMENT',
      entityId: payment.paymentId,
      performedBy: req.user ? req.user.username : 'cpnraja',
      ipAddress: req.ip,
      newState: {
        status: 'REVERSED',
        reason,
      },
      details: `Reversed payment ${payment.paymentId} for Day ${payment.dayNumber} on ${account.accountId}`,
    });

    res.json({
      success: true,
      message: `Payment ${payment.paymentId} successfully reversed.`,
      payment: result.payment,
      account: result.account,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * 11 KPI Summary Cards + Today's Collections Dashboard
 */
const getDailyCollectionDashboardSummary = async (req, res, next) => {
  try {
    const todayKolkata = DateTime.now().setZone(CONSTANTS.DEFAULT_TIMEZONE).startOf('day');
    const todayStart = todayKolkata.toJSDate();
    const todayEnd = todayKolkata.endOf('day').toJSDate();

    const [
      activeCount,
      completedCount,
      overdueCount,
      allAccounts,
      todayPayments,
    ] = await Promise.all([
      DailyCollectionAccount.countDocuments({ status: { $in: ['ACTIVE', 'Active', 'active'] } }),
      DailyCollectionAccount.countDocuments({ status: { $in: ['COMPLETED', 'Completed', 'completed'] } }),
      DailyCollectionAccount.countDocuments({ status: { $in: ['OVERDUE', 'Overdue', 'overdue'] } }),
      DailyCollectionAccount.find(
        {},
        'grossPrincipalPaise netDisbursementPaise upfrontInterestPaise additionalInterestDays dailyInstalmentPaise totalCollectedPaise totalOutstandingPaise scheme status daysMissed startDate expectedCompletionDate'
      ).lean(),
      DailyCollectionPayment.find({
        paymentDate: { $gte: todayStart, $lte: todayEnd },
        status: { $in: ['CONFIRMED', 'Confirmed', 'confirmed', 'PAID', 'Paid'] },
      }).lean(),
    ]);

    let grossPrincipalDisbursedPaise = 0;
    let netDisbursedPaise = 0;
    let upfrontInterestDeductedPaise = 0;
    let extendedDayInterestExpectedPaise = 0;
    let totalCollectionsReceivedPaise = 0;
    let totalOutstandingBalancePaise = 0;
    let totalMissedDays = 0;
    let todayExpectedPaise = 0;

    for (const acc of allAccounts) {
      grossPrincipalDisbursedPaise += acc.grossPrincipalPaise || 0;
      netDisbursedPaise += acc.netDisbursementPaise || 0;
      upfrontInterestDeductedPaise += acc.upfrontInterestPaise || 0;
      if (acc.scheme === 'EXTENDED_DAYS') {
        extendedDayInterestExpectedPaise += (acc.additionalInterestDays || 0) * (acc.dailyInstalmentPaise || 0);
      }
      totalCollectionsReceivedPaise += acc.totalCollectedPaise || 0;
      totalOutstandingBalancePaise += acc.totalOutstandingPaise || 0;
      totalMissedDays += acc.daysMissed || 0;

      // Expected for today: if account is active and has an instalment
      const st = (acc.status || '').toUpperCase();
      if (st === 'ACTIVE') {
        todayExpectedPaise += acc.dailyInstalmentPaise || 0;
      }
    }

    let todayActualPaise = 0;
    for (const p of todayPayments) {
      todayActualPaise += p.amountPaise || 0;
    }

    res.json({
      success: true,
      summary: {
        // 11 KPIs requested in spec
        totalActiveAccounts: activeCount + overdueCount,
        grossPrincipalDisbursedRupees: toRupees(grossPrincipalDisbursedPaise),
        grossPrincipalDisbursedPaise,
        netDisbursedRupees: toRupees(netDisbursedPaise),
        netDisbursedPaise,
        upfrontInterestDeductedRupees: toRupees(upfrontInterestDeductedPaise),
        upfrontInterestDeductedPaise,
        extendedDayInterestExpectedRupees: toRupees(extendedDayInterestExpectedPaise),
        extendedDayInterestExpectedPaise,
        totalCollectionsReceivedRupees: toRupees(totalCollectionsReceivedPaise),
        totalCollectionsReceivedPaise,
        totalOutstandingBalanceRupees: toRupees(totalOutstandingBalancePaise),
        totalOutstandingBalancePaise,
        todayExpectedRupees: toRupees(todayExpectedPaise),
        todayExpectedPaise,
        todayActualRupees: toRupees(todayActualPaise),
        todayActualPaise,
        missedCollectionsCount: totalMissedDays,
        completedAccountsCount: completedCount,
        overdueAccountsCount: overdueCount,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * 10 Daily Collection Reports
 */
const getDailyCollectionReports = async (req, res, next) => {
  try {
    const { reportType, startDate, endDate, scheme, status, date } = req.query;

    switch (reportType) {
      case 'daily-summary': {
        // Date-wise expected vs collected
        const start = startDate ? new Date(startDate) : DateTime.now().setZone(CONSTANTS.DEFAULT_TIMEZONE).minus({ days: 30 }).toJSDate();
        const end = endDate ? new Date(endDate) : new Date();

        const payments = await DailyCollectionPayment.aggregate([
          {
            $match: {
              paymentDate: { $gte: start, $lte: end },
              status: 'CONFIRMED',
            },
          },
          {
            $group: {
              _id: { $dateToString: { format: '%Y-%m-%d', date: '$paymentDate', timezone: CONSTANTS.DEFAULT_TIMEZONE } },
              totalCollectedPaise: { $sum: '$amountPaise' },
              principalCollectedPaise: { $sum: '$principalAllocationPaise' },
              interestCollectedPaise: { $sum: '$interestAllocationPaise' },
              collectionsCount: { $sum: 1 },
            },
          },
          { $sort: { _id: -1 } },
        ]);

        return res.json({
          success: true,
          reportType,
          data: payments.map((p) => ({
            date: p._id,
            totalCollectedRupees: toRupees(p.totalCollectedPaise),
            principalCollectedRupees: toRupees(p.principalCollectedPaise),
            interestCollectedRupees: toRupees(p.interestCollectedPaise),
            collectionsCount: p.collectionsCount,
          })),
        });
      }

      case 'account-status': {
        const query = {};
        if (scheme) query.scheme = scheme;
        if (status) query.status = status;

        const accounts = await DailyCollectionAccount.find(query)
          .select('-schedule')
          .sort({ accountId: -1 })
          .lean();

        return res.json({
          success: true,
          reportType,
          totalAccounts: accounts.length,
          data: accounts.map((a) => ({
            accountId: a.accountId,
            customerName: a.customerName,
            customerMobile: a.customerMobile,
            scheme: a.scheme,
            status: a.status,
            grossPrincipalRupees: toRupees(a.grossPrincipalPaise),
            dailyInstalmentRupees: toRupees(a.dailyInstalmentPaise),
            totalCollectedRupees: toRupees(a.totalCollectedPaise),
            totalOutstandingRupees: toRupees(a.totalOutstandingPaise),
            daysCompleted: a.daysCompleted,
            daysRemaining: a.daysRemaining,
            daysMissed: a.daysMissed,
            startDate: a.startDate,
            expectedCompletionDate: a.expectedCompletionDate,
          })),
        });
      }

      case 'scheme-comparison': {
        const stats = await DailyCollectionAccount.aggregate([
          {
            $group: {
              _id: '$scheme',
              accountCount: { $sum: 1 },
              totalGrossPaise: { $sum: '$grossPrincipalPaise' },
              totalNetDisbursedPaise: { $sum: '$netDisbursementPaise' },
              totalUpfrontInterestPaise: { $sum: '$upfrontInterestPaise' },
              totalCollectedPaise: { $sum: '$totalCollectedPaise' },
              totalOutstandingPaise: { $sum: '$totalOutstandingPaise' },
            },
          },
        ]);

        return res.json({
          success: true,
          reportType,
          data: stats.map((s) => ({
            scheme: s._id,
            schemeLabel: s._id === 'UPFRONT_DEDUCTION' ? 'Scheme A: Upfront Deduction' : 'Scheme B: Extended Days',
            accountCount: s.accountCount,
            totalGrossRupees: toRupees(s.totalGrossPaise),
            totalNetDisbursedRupees: toRupees(s.totalNetDisbursedPaise),
            totalUpfrontInterestRupees: toRupees(s.totalUpfrontInterestPaise),
            totalCollectedRupees: toRupees(s.totalCollectedPaise),
            totalOutstandingRupees: toRupees(s.totalOutstandingPaise),
          })),
        });
      }

      case 'collection-sheet': {
        // Daily collection sheet for field collectors for a specific date
        const targetDate = date ? DateTime.fromISO(date, { zone: CONSTANTS.DEFAULT_TIMEZONE }).startOf('day') : DateTime.now().setZone(CONSTANTS.DEFAULT_TIMEZONE).startOf('day');
        const dayStart = targetDate.toJSDate();
        const dayEnd = targetDate.endOf('day').toJSDate();

        const activeAccounts = await DailyCollectionAccount.find({
          status: { $in: ['ACTIVE', 'OVERDUE'] },
          'schedule.scheduledDate': { $gte: dayStart, $lte: dayEnd },
        }).lean();

        const sheet = [];
        for (const acc of activeAccounts) {
          const item = acc.schedule.find((s) => {
            const sDate = DateTime.fromJSDate(s.scheduledDate).setZone(CONSTANTS.DEFAULT_TIMEZONE).startOf('day');
            return sDate.hasSame(targetDate, 'day');
          });

          if (item) {
            sheet.push({
              accountId: acc.accountId,
              customerName: acc.customerName,
              customerMobile: acc.customerMobile,
              scheme: acc.scheme,
              dayNumber: item.dayNumber,
              category: item.category,
              expectedRupees: toRupees(item.expectedPaise),
              status: item.status,
              collectedRupees: toRupees(item.collectedPaise),
            });
          }
        }

        return res.json({
          success: true,
          reportType,
          date: targetDate.toISODate(),
          totalExpectedRupees: sheet.reduce((sum, r) => sum + r.expectedRupees, 0),
          totalCollectedRupees: sheet.reduce((sum, r) => sum + r.collectedRupees, 0),
          data: sheet,
        });
      }

      case 'defaulters': {
        const defaulters = await DailyCollectionAccount.find({
          $or: [{ status: 'OVERDUE' }, { daysMissed: { $gt: 0 } }],
        })
          .select('-schedule')
          .sort({ daysMissed: -1 })
          .lean();

        return res.json({
          success: true,
          reportType,
          count: defaulters.length,
          data: defaulters.map((d) => ({
            accountId: d.accountId,
            customerName: d.customerName,
            customerMobile: d.customerMobile,
            scheme: d.scheme,
            daysMissed: d.daysMissed,
            daysCompleted: d.daysCompleted,
            dailyInstalmentRupees: toRupees(d.dailyInstalmentPaise),
            totalOutstandingRupees: toRupees(d.totalOutstandingPaise),
            status: d.status,
            expectedCompletionDate: d.expectedCompletionDate,
          })),
        });
      }

      case 'partial-payments': {
        const accountsWithPartials = await DailyCollectionAccount.find({
          'schedule.status': 'PARTIAL',
        }).lean();

        const partialList = [];
        for (const acc of accountsWithPartials) {
          const partials = acc.schedule.filter((s) => s.status === 'PARTIAL');
          for (const p of partials) {
            partialList.push({
              accountId: acc.accountId,
              customerName: acc.customerName,
              customerMobile: acc.customerMobile,
              dayNumber: p.dayNumber,
              scheduledDate: p.scheduledDate,
              expectedRupees: toRupees(p.expectedPaise),
              collectedRupees: toRupees(p.collectedPaise),
              shortageRupees: toRupees(p.expectedPaise - p.collectedPaise),
            });
          }
        }

        return res.json({
          success: true,
          reportType,
          count: partialList.length,
          data: partialList,
        });
      }

      case 'maturity-forecast': {
        // Accounts due to complete in upcoming months
        const accounts = await DailyCollectionAccount.find({
          status: { $in: ['ACTIVE', 'OVERDUE'] },
        })
          .select('-schedule')
          .sort({ expectedCompletionDate: 1 })
          .lean();

        return res.json({
          success: true,
          reportType,
          count: accounts.length,
          data: accounts.map((a) => ({
            accountId: a.accountId,
            customerName: a.customerName,
            customerMobile: a.customerMobile,
            scheme: a.scheme,
            expectedCompletionDate: a.expectedCompletionDate,
            daysRemaining: a.daysRemaining,
            totalOutstandingRupees: toRupees(a.totalOutstandingPaise),
            dailyInstalmentRupees: toRupees(a.dailyInstalmentPaise),
          })),
        });
      }

      case 'realization': {
        // Principal vs Interest realization
        const summary = await DailyCollectionAccount.aggregate([
          {
            $group: {
              _id: null,
              totalGrossPaise: { $sum: '$grossPrincipalPaise' },
              totalPrincipalCollectedPaise: { $sum: '$principalCollectedPaise' },
              totalUpfrontInterestPaise: { $sum: '$upfrontInterestPaise' },
              totalExtendedInterestCollectedPaise: { $sum: '$interestCollectedPaise' },
              totalOutstandingPaise: { $sum: '$totalOutstandingPaise' },
            },
          },
        ]);

        const s = summary[0] || {};
        return res.json({
          success: true,
          reportType,
          data: {
            totalGrossPrincipalRupees: toRupees(s.totalGrossPaise || 0),
            totalPrincipalRecoveredRupees: toRupees(s.totalPrincipalCollectedPaise || 0),
            principalRecoveryRatePercent: s.totalGrossPaise > 0
              ? Number(((s.totalPrincipalCollectedPaise / s.totalGrossPaise) * 100).toFixed(2))
              : 0,
            upfrontInterestEarnedRupees: toRupees(s.totalUpfrontInterestPaise || 0),
            extendedInterestEarnedRupees: toRupees(s.totalExtendedInterestCollectedPaise || 0),
            totalInterestRealizedRupees: toRupees((s.totalUpfrontInterestPaise || 0) + (s.totalExtendedInterestCollectedPaise || 0)),
            totalOutstandingBalanceRupees: toRupees(s.totalOutstandingPaise || 0),
          },
        });
      }

      case 'consolidated': {
        const [accSummary, paymentSummary] = await Promise.all([
          DailyCollectionAccount.aggregate([
            {
              $group: {
                _id: null,
                totalAccounts: { $sum: 1 },
                activeAccounts: { $sum: { $cond: [{ $eq: ['$status', 'ACTIVE'] }, 1, 0] } },
                completedAccounts: { $sum: { $cond: [{ $eq: ['$status', 'COMPLETED'] }, 1, 0] } },
                overdueAccounts: { $sum: { $cond: [{ $eq: ['$status', 'OVERDUE'] }, 1, 0] } },
                grossPaise: { $sum: '$grossPrincipalPaise' },
                netDisbursedPaise: { $sum: '$netDisbursementPaise' },
                upfrontInterestPaise: { $sum: '$upfrontInterestPaise' },
                collectedPaise: { $sum: '$totalCollectedPaise' },
                outstandingPaise: { $sum: '$totalOutstandingPaise' },
              },
            },
          ]),
          DailyCollectionPayment.aggregate([
            {
              $match: { status: 'CONFIRMED' },
            },
            {
              $group: {
                _id: '$paymentMethod',
                totalPaise: { $sum: '$amountPaise' },
                count: { $sum: 1 },
              },
            },
          ]),
        ]);

        const a = accSummary[0] || {};
        return res.json({
          success: true,
          reportType,
          data: {
            totalAccounts: a.totalAccounts || 0,
            activeAccounts: a.activeAccounts || 0,
            completedAccounts: a.completedAccounts || 0,
            overdueAccounts: a.overdueAccounts || 0,
            grossPrincipalRupees: toRupees(a.grossPaise || 0),
            netDisbursedRupees: toRupees(a.netDisbursedPaise || 0),
            upfrontInterestRupees: toRupees(a.upfrontInterestPaise || 0),
            totalCollectedRupees: toRupees(a.collectedPaise || 0),
            totalOutstandingRupees: toRupees(a.outstandingPaise || 0),
            paymentMethodBreakdown: paymentSummary.map((m) => ({
              method: m._id,
              amountRupees: toRupees(m.totalPaise),
              count: m.count,
            })),
          },
        });
      }

      default:
        return res.status(400).json({ success: false, message: `Unsupported report type: ${reportType}` });
    }
  } catch (error) {
    next(error);
  }
};

/**
 * Delete / Reverse Daily Collection Account
 * Safeguards:
 * - If 0 payments recorded: Safe hard delete of duplicate account, rolls back initial disbursement and upfront interest, restores customer aggregates.
 * - If payments exist: Controlled reversal and archive workflow, reverses payments and upfront interest, restores cash in hand, marks status CANCELLED.
 */
const deleteDailyCollectionAccount = async (req, res, next) => {
  try {
    const { id } = req.params;
    const account = await DailyCollectionAccount.findById(id);
    if (!account) {
      return res.status(404).json({ success: false, message: 'Daily Collection account not found.' });
    }

    if (account.status === 'CANCELLED' || account.status === 'REVERSED') {
      return res.status(400).json({ success: false, message: 'This Daily Collection account is already cancelled or reversed.' });
    }

    const reason = (req.body && req.body.reason && req.body.reason.trim()) || 'Daily Collection account deleted/reversed by admin';

    // Check for existing payments
    const payments = await DailyCollectionPayment.find({
      collectionAccountId: account._id,
      status: { $ne: CONSTANTS.PAYMENT_STATUS.REVERSED },
    });

    const isCleanDelete = payments.length === 0 && (account.totalCollectedPaise || 0) === 0;

    const result = await runInTransaction(async (session) => {
      const customer = await Customer.findById(account.customerId);

      if (isCleanDelete) {
        // CASE A: CLEAN SAFE DELETE (No dependent payment records)
        // 1. Remove/Reverse linked upfront collection and its transaction
        if (account.upfrontCollectionId) {
          const upfrontCol = await Collection.findById(account.upfrontCollectionId);
          if (upfrontCol) {
            await Transaction.deleteMany({ collectionId: upfrontCol._id }, session ? { session } : undefined);
            await Collection.findByIdAndDelete(upfrontCol._id, session ? { session } : undefined);
          }
        }
        await Collection.deleteMany(
          {
            $or: [
              { loanCode: account.accountId },
              { idempotencyKey: `UPFRONT-${account.accountId}` },
              { idempotencyKey: { $regex: new RegExp(`^UPFRONT-${account.accountId}`) } },
            ],
          },
          session ? { session } : undefined
        );

        // 2. Remove disbursement or legacy opening transaction
        await Transaction.deleteMany(
          {
            referenceId: account.accountId,
            type: {
              $in: [
                CONSTANTS.TRANSACTION_TYPES.DISBURSEMENT,
                CONSTANTS.TRANSACTION_TYPES.LOAN_DISBURSEMENT,
                CONSTANTS.TRANSACTION_TYPES.LEGACY_LOAN_OPENING,
              ],
            },
          },
          session ? { session } : undefined
        );

        // 3. Restore customer totals
        if (customer) {
          customer.totalLentPaise = Math.max(0, (customer.totalLentPaise || 0) - (account.grossPrincipalPaise || 0));
          customer.outstandingPrincipalPaise = Math.max(0, (customer.outstandingPrincipalPaise || 0) - (account.outstandingPrincipalPaise || 0));
          customer.totalInterestPaidPaise = Math.max(0, (customer.totalInterestPaidPaise || 0) - (account.upfrontInterestPaise || 0));
          customer.totalPrincipalPaidPaise = Math.max(0, (customer.totalPrincipalPaidPaise || 0) - (account.totalCollectedPaise || 0));
          customer.activeLoansCount = Math.max(0, (customer.activeLoansCount || 1) - 1);
          await customer.save(session ? { session } : undefined);
        }

        // 4. Remove linked Loan record if created
        await Loan.deleteMany(
          {
            $or: [
              { _id: account.loanId },
              { 'dailyCollectionDetails.collectionAccountId': account._id },
              { dailyCollectionAccountId: account._id },
              { loanId: account.accountId },
              { loanId: account.loanCode },
            ],
          },
          session ? { session } : undefined
        );

        // 5. Delete the Daily Collection Account document
        await DailyCollectionAccount.findByIdAndDelete(account._id, session ? { session } : undefined);

        return { actionType: 'HARD_DELETE', accountId: account.accountId };
      } else {
        // CASE B: CONTROLLED REVERSAL & ARCHIVE (Payments exist)
        // 1. Reverse all active payments
        for (const payment of payments) {
          payment.status = CONSTANTS.PAYMENT_STATUS.REVERSED;
          payment.reversedAt = new Date();
          payment.reversedBy = req.user?.username || 'admin';
          payment.reversalReason = `Account ${account.accountId} deleted: ${reason}`;
          await payment.save(session ? { session } : undefined);

          // Create compensating reversal transaction for this payment
          const revTxnId = await generateTransactionId();
          const revTxn = new Transaction({
            transactionId: revTxnId,
            customerId: account.customerId,
            date: new Date(),
            type: CONSTANTS.TRANSACTION_TYPES.REVERSAL,
            principalDebitPaise: payment.principalPaidPaise || 0,
            principalCreditPaise: 0,
            interestDebitPaise: payment.interestPaidPaise || 0,
            interestCreditPaise: 0,
            penaltyDebitPaise: payment.penaltyPaidPaise || 0,
            penaltyCreditPaise: 0,
            balancePrincipalPaise: account.grossPrincipalPaise,
            balanceInterestPaise: 0,
            balancePenaltyPaise: 0,
            balanceTotalPaise: account.grossPrincipalPaise,
            referenceId: payment.paymentId,
            remarks: `REVERSAL of payment ${payment.paymentId} on account ${account.accountId}: ${reason}`,
            performedBy: req.user?.username || 'admin',
          });
          await revTxn.save(session ? { session } : undefined);
        }

        // 2. Reverse linked upfront collection if exists
        if (account.upfrontCollectionId) {
          const upfrontCol = await Collection.findById(account.upfrontCollectionId);
          if (upfrontCol && upfrontCol.status !== CONSTANTS.COLLECTION_STATUS.REVERSED) {
            upfrontCol.status = CONSTANTS.COLLECTION_STATUS.REVERSED;
            const revTxnId = await generateTransactionId();
            upfrontCol.reversal = {
              reversedAt: new Date(),
              reversedBy: req.user?.username || 'admin',
              reason: `Account ${account.accountId} reversed: ${reason}`,
              reversalTransactionId: revTxnId,
            };
            await upfrontCol.save(session ? { session } : undefined);

            const revColTxn = new Transaction({
              transactionId: revTxnId,
              customerId: account.customerId,
              collectionId: upfrontCol._id,
              date: new Date(),
              type: CONSTANTS.TRANSACTION_TYPES.REVERSAL,
              principalDebitPaise: 0,
              principalCreditPaise: 0,
              interestDebitPaise: upfrontCol.interestAllocationPaise || upfrontCol.totalAmountPaise,
              interestCreditPaise: 0,
              penaltyDebitPaise: 0,
              penaltyCreditPaise: 0,
              balancePrincipalPaise: account.outstandingPrincipalPaise,
              balanceInterestPaise: 0,
              balanceTotalPaise: account.outstandingPrincipalPaise,
              referenceId: upfrontCol.receiptNumber,
              remarks: `REVERSAL of upfront interest [${upfrontCol.receiptNumber}] for DC ${account.accountId}: ${reason}`,
              performedBy: req.user?.username || 'admin',
            });
            await revColTxn.save(session ? { session } : undefined);
          }
        }

        // 3. Create disbursement reversal transaction
        const revDisbTxnId = await generateTransactionId();
        const revDisbTxn = new Transaction({
          transactionId: revDisbTxnId,
          customerId: account.customerId,
          date: new Date(),
          type: CONSTANTS.TRANSACTION_TYPES.REVERSAL,
          principalDebitPaise: 0,
          principalCreditPaise: account.grossPrincipalPaise,
          interestDebitPaise: 0,
          interestCreditPaise: 0,
          balancePrincipalPaise: 0,
          balanceInterestPaise: 0,
          balanceTotalPaise: 0,
          referenceId: account.accountId,
          remarks: `REVERSAL of Daily Collection disbursement [${account.accountId}]: ${reason}`,
          performedBy: req.user?.username || 'admin',
        });
        await revDisbTxn.save(session ? { session } : undefined);

        // 4. Mark account as CANCELLED and reset balances
        account.status = 'CANCELLED';
        account.outstandingPrincipalPaise = 0;
        account.remarks = (account.remarks ? `${account.remarks} | ` : '') + `Cancelled/Reversed: ${reason}`;
        await account.save(session ? { session } : undefined);

        // 5. Update customer totals
        if (customer) {
          customer.totalLentPaise = Math.max(0, (customer.totalLentPaise || 0) - (account.grossPrincipalPaise || 0));
          customer.outstandingPrincipalPaise = Math.max(0, (customer.outstandingPrincipalPaise || 0) - (account.outstandingPrincipalPaise || 0));
          customer.totalPrincipalPaidPaise = Math.max(0, (customer.totalPrincipalPaidPaise || 0) - (account.principalPaidPaise || 0));
          customer.totalInterestPaidPaise = Math.max(0, (customer.totalInterestPaidPaise || 0) - (account.upfrontInterestPaise || 0));
          customer.activeLoanCount = Math.max(0, (customer.activeLoanCount || 1) - 1);
          await customer.save(session ? { session } : undefined);
        }

        // 6. Mark linked Loan record as CANCELLED
        await Loan.updateMany(
          {
            $or: [
              { dailyCollectionAccountId: account._id },
              { loanId: account.accountId },
            ],
          },
          { status: 'CANCELLED', outstandingPrincipalPaise: 0 },
          session ? { session } : undefined
        );

        return { actionType: 'REVERSAL', accountId: account.accountId };
      }
    });

    invalidateDashboardCache();

    await logAuditEvent({
      action: result.actionType === 'HARD_DELETE' ? 'DELETE_DAILY_COLLECTION_ACCOUNT' : 'REVERSE_DAILY_COLLECTION_ACCOUNT',
      entityType: 'DAILY_COLLECTION',
      entityId: account._id,
      performedBy: req.user?.username || 'admin',
      ipAddress: req.ip,
      details: `${result.actionType === 'HARD_DELETE' ? 'Clean deletion' : 'Controlled reversal'} of Daily Collection account ${account.accountId} for customer ${account.customerName}. Reason: ${reason}`,
    });

    res.status(200).json({
      success: true,
      actionType: result.actionType,
      message: result.actionType === 'HARD_DELETE'
        ? `Daily Collection account ${account.accountId} deleted successfully.`
        : `Daily Collection account ${account.accountId} and dependent records safely reversed and archived.`,
    });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  previewDailyCollection,
  createDailyCollectionAccount,
  createLegacyDailyCollectionAccount,
  getDailyCollectionAccounts,
  getDailyCollectionAccountById,
  updateDailyCollectionAccount,
  deleteDailyCollectionAccount,
  recordDailyCollectionPayment,
  reverseDailyCollectionPayment,
  getDailyCollectionDashboardSummary,
  getDailyCollectionReports,
};
