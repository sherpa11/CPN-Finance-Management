const Transaction = require('../models/Transaction');
const Loan = require('../models/Loan');
const Customer = require('../models/Customer');
const { toRupees } = require('../services/calculationEngine');

/**
 * Get Detailed Ledger for a specific Loan
 */
const getLoanLedger = async (req, res, next) => {
  try {
    const { loanId } = req.params;
    const { startDate, endDate } = req.query;

    const loan = await Loan.findById(loanId).populate('customerId');
    if (!loan) {
      return res.status(404).json({ success: false, message: 'Loan not found' });
    }

    const query = { loanId: loan._id };
    if (startDate || endDate) {
      query.date = {};
      if (startDate) query.date.$gte = new Date(startDate);
      if (endDate) {
        const end = new Date(endDate);
        end.setHours(23, 59, 59, 999);
        query.date.$lte = end;
      }
    }

    const transactions = await Transaction.find(query).sort({ date: 1, createdAt: 1 }).lean();

    const formattedTxns = transactions.map((t) => ({
      id: t._id,
      transactionId: t.transactionId,
      date: t.date,
      type: t.type,
      principalDebitRupees: toRupees(t.principalDebitPaise),
      principalCreditRupees: toRupees(t.principalCreditPaise),
      interestDebitRupees: toRupees(t.interestDebitPaise),
      interestCreditRupees: toRupees(t.interestCreditPaise),
      penaltyDebitRupees: toRupees(t.penaltyDebitPaise || 0),
      penaltyCreditRupees: toRupees(t.penaltyCreditPaise || 0),
      balancePrincipalRupees: toRupees(t.balancePrincipalPaise),
      balanceInterestRupees: toRupees(t.balanceInterestPaise),
      balancePenaltyRupees: toRupees(t.balancePenaltyPaise || 0),
      balanceTotalRupees: toRupees(t.balanceTotalPaise),
      remarks: t.remarks,
      referenceId: t.referenceId,
      performedBy: t.performedBy,
    }));

    const isDC = loan.vattiType === 'DAILY_COLLECTION' || loan.vattiType === 'MEATER';
    const isSchemeB = isDC && loan.calculationConfigSnapshot?.scheme === 'EXTENDED_DAYS';
    const effectiveOutstandingInterestPaise = isDC
      ? (isSchemeB ? (loan.outstandingInterestPaise || 0) : 0)
      : (loan.outstandingInterestPaise || 0);
    const effectiveAccruedInterestPaise = isDC ? 0 : (loan.accruedInterestPaise || 0);

    res.json({
      success: true,
      ledger: {
        loan,
        customer: loan.customerId,
        summary: {
          originalPrincipalRupees: toRupees(loan.principalPaise),
          upfrontInterestRupees: toRupees(loan.upfrontInterestPaise || 0),
          totalPrincipalPaidRupees: toRupees(loan.totalPrincipalPaidPaise),
          totalInterestPaidRupees: toRupees(loan.totalInterestPaidPaise),
          penaltyPaidRupees: toRupees(loan.penaltyPaidPaise || 0),
          penaltyOutstandingRupees: toRupees(loan.penaltyOutstandingPaise || 0),
          accruedInterestRupees: toRupees(effectiveAccruedInterestPaise),
          outstandingPrincipalRupees: toRupees(loan.outstandingPrincipalPaise),
          outstandingInterestRupees: toRupees(effectiveOutstandingInterestPaise),
          totalOutstandingRupees: toRupees(loan.outstandingPrincipalPaise + effectiveOutstandingInterestPaise + (loan.penaltyOutstandingPaise || 0)),
        },
        transactions: formattedTxns,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Get Comprehensive Customer Ledger across all their loans
 */
const getCustomerLedger = async (req, res, next) => {
  try {
    const { customerId } = req.params;
    const { startDate, endDate, loanId } = req.query;

    const customer = await Customer.findById(customerId);
    if (!customer) {
      return res.status(404).json({ success: false, message: 'Customer not found' });
    }

    const query = { customerId: customer._id };
    if (loanId && loanId !== 'ALL') {
      query.loanId = loanId;
    }

    if (startDate || endDate) {
      query.date = {};
      if (startDate) query.date.$gte = new Date(startDate);
      if (endDate) {
        const end = new Date(endDate);
        end.setHours(23, 59, 59, 999);
        query.date.$lte = end;
      }
    }

    const transactions = await Transaction.find(query)
      .populate('loanId', 'loanId vattiType')
      .sort({ date: 1, createdAt: 1 })
      .lean();

    const loans = await Loan.find({ customerId: customer._id }).sort({ startDate: 1 }).lean();

    const formattedTxns = transactions.map((t) => ({
      id: t._id,
      transactionId: t.transactionId,
      loanCode: t.loanId?.loanId || 'N/A',
      financeType: t.loanId?.vattiType || 'N/A',
      vattiType: t.loanId?.vattiType || 'N/A',
      date: t.date,
      type: t.type,
      principalDebitRupees: toRupees(t.principalDebitPaise),
      principalCreditRupees: toRupees(t.principalCreditPaise),
      interestDebitRupees: toRupees(t.interestDebitPaise),
      interestCreditRupees: toRupees(t.interestCreditPaise),
      penaltyDebitRupees: toRupees(t.penaltyDebitPaise || 0),
      penaltyCreditRupees: toRupees(t.penaltyCreditPaise || 0),
      balancePrincipalRupees: toRupees(t.balancePrincipalPaise),
      balanceInterestRupees: toRupees(t.balanceInterestPaise),
      balancePenaltyRupees: toRupees(t.balancePenaltyPaise || 0),
      balanceTotalRupees: toRupees(t.balanceTotalPaise),
      remarks: t.remarks,
      referenceId: t.referenceId,
      performedBy: t.performedBy,
    }));

    const totalPenaltyPaidPaise = loans.reduce((s, l) => s + (l.penaltyPaidPaise || 0), 0);
    const totalPenaltyOutstandingPaise = loans.reduce((s, l) => s + (l.penaltyOutstandingPaise || 0), 0);
    const effectiveCustomerOutstandingInterestPaise = loans.reduce((s, l) => {
      const isDC = l.vattiType === 'DAILY_COLLECTION' || l.vattiType === 'MEATER';
      const isSchemeB = isDC && l.calculationConfigSnapshot?.scheme === 'EXTENDED_DAYS';
      return s + (isDC ? (isSchemeB ? (l.outstandingInterestPaise || 0) : 0) : (l.outstandingInterestPaise || 0));
    }, 0);

    res.json({
      success: true,
      ledger: {
        customer,
        loans,
        summary: {
          totalLentRupees: toRupees(customer.totalLentPaise),
          totalPrincipalPaidRupees: toRupees(customer.totalPrincipalPaidPaise),
          totalInterestPaidRupees: toRupees(customer.totalInterestPaidPaise),
          totalPenaltyPaidRupees: toRupees(totalPenaltyPaidPaise),
          totalPenaltyOutstandingRupees: toRupees(totalPenaltyOutstandingPaise),
          outstandingPrincipalRupees: toRupees(customer.outstandingPrincipalPaise),
          outstandingInterestRupees: toRupees(effectiveCustomerOutstandingInterestPaise),
          totalOutstandingRupees: toRupees(customer.outstandingPrincipalPaise + effectiveCustomerOutstandingInterestPaise + totalPenaltyOutstandingPaise),
        },
        transactions: formattedTxns,
      },
    });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  getLoanLedger,
  getCustomerLedger,
};
