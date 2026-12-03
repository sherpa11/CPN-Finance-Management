const Transaction = require('../models/Transaction');
const Loan = require('../models/Loan');
const Customer = require('../models/Customer');
const { toRupees, getAuthoritativeLoanFinancials } = require('../services/calculationEngine');
const { buildDailyCollectionAccountMap, getLinkedDcAccount } = require('../utils/dcLookup');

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

    const dcAccountMap = await buildDailyCollectionAccountMap([loan]);
    const fin = getAuthoritativeLoanFinancials(loan, new Date(), getLinkedDcAccount(dcAccountMap, loan));

    res.json({
      success: true,
      ledger: {
        loan,
        customer: loan.customerId,
        summary: {
          originalPrincipalRupees: fin.grossPrincipalRupees,
          grossPrincipalRupees: fin.grossPrincipalRupees,
          upfrontInterestRupees: toRupees(loan.upfrontInterestPaise || 0),
          totalPrincipalPaidRupees: toRupees(loan.totalPrincipalPaidPaise),
          totalInterestPaidRupees: toRupees(loan.totalInterestPaidPaise),
          penaltyPaidRupees: toRupees(loan.penaltyPaidPaise || 0),
          penaltyOutstandingRupees: fin.penaltyOutstandingRupees,
          interestToBePaidRupees: fin.interestToBePaidRupees,
          interestToBePaidPaise: fin.interestToBePaidPaise,
          accruedInterestRupees: fin.interestToBePaidRupees,
          outstandingPrincipalRupees: fin.outstandingPrincipalRupees,
          outstandingInterestRupees: fin.interestToBePaidRupees,
          totalOutstandingRupees: fin.totalOutstandingRupees,
          lastDuePaidDate: fin.lastDuePaidDate,
          unpaidRenewalPeriods: fin.unpaidRenewalPeriods,
          completedRenewals: fin.completedRenewals,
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

    const dcAccountMap = await buildDailyCollectionAccountMap(loans);

    const enrichedLoans = loans.map((l) => {
      const fin = getAuthoritativeLoanFinancials(l, new Date(), getLinkedDcAccount(dcAccountMap, l));
      return {
        ...l,
        grossPrincipalRupees: fin.grossPrincipalRupees,
        interestToBePaidRupees: fin.interestToBePaidRupees,
        interestToBePaidPaise: fin.interestToBePaidPaise,
        outstandingInterestRupees: fin.interestToBePaidRupees,
        outstandingPrincipalRupees: fin.outstandingPrincipalRupees,
        penaltyOutstandingRupees: fin.penaltyOutstandingRupees,
        totalOutstandingRupees: fin.totalOutstandingRupees,
        lastDuePaidDate: fin.lastDuePaidDate,
        unpaidRenewalPeriods: fin.unpaidRenewalPeriods,
        completedRenewals: fin.completedRenewals,
        penaltyBreakdown: fin.penaltyBreakdown,
      };
    });

    const summaryLoans = (loanId && loanId !== 'ALL')
      ? enrichedLoans.filter((l) => String(l._id) === String(loanId))
      : enrichedLoans;

    let totalGrossPrincipalPaise = 0;
    let totalPrincipalPaidInScopePaise = 0;
    let totalInterestPaidInScopePaise = 0;
    let totalPenaltyPaidPaise = 0;
    let totalPenaltyOutstandingPaise = 0;
    let totalOutstandingInterestPaise = 0;
    let totalOutstandingPrincipalPaise = 0;
    let totalOutstandingBalancePaise = 0;
    let latestDuePaidDate = null;

    for (const l of summaryLoans) {
      const fin = getAuthoritativeLoanFinancials(l, new Date(), getLinkedDcAccount(dcAccountMap, l));
      totalGrossPrincipalPaise += fin.grossPrincipalPaise;
      totalPrincipalPaidInScopePaise += (l.totalPrincipalPaidPaise || 0);
      totalInterestPaidInScopePaise += (l.totalInterestPaidPaise || 0);
      totalPenaltyPaidPaise += (l.penaltyPaidPaise || 0);
      totalPenaltyOutstandingPaise += fin.penaltyOutstandingPaise;
      totalOutstandingInterestPaise += fin.interestToBePaidPaise;
      totalOutstandingPrincipalPaise += fin.outstandingPrincipalPaise;
      totalOutstandingBalancePaise += fin.totalOutstandingPaise;
      if (fin.lastDuePaidDate) {
        if (!latestDuePaidDate || new Date(fin.lastDuePaidDate) > new Date(latestDuePaidDate)) {
          latestDuePaidDate = fin.lastDuePaidDate;
        }
      }
    }

    const isFilteredSingleLoan = Boolean(loanId && loanId !== 'ALL' && summaryLoans.length === 1);

    res.json({
      success: true,
      ledger: {
        customer,
        loans: enrichedLoans,
        summary: {
          grossPrincipalRupees: toRupees(totalGrossPrincipalPaise),
          totalLentRupees: isFilteredSingleLoan ? toRupees(totalGrossPrincipalPaise) : toRupees(customer.totalLentPaise),
          totalPrincipalPaidRupees: isFilteredSingleLoan ? toRupees(totalPrincipalPaidInScopePaise) : toRupees(customer.totalPrincipalPaidPaise),
          totalInterestPaidRupees: isFilteredSingleLoan ? toRupees(totalInterestPaidInScopePaise) : toRupees(customer.totalInterestPaidPaise),
          totalPenaltyPaidRupees: toRupees(totalPenaltyPaidPaise),
          totalPenaltyOutstandingRupees: toRupees(totalPenaltyOutstandingPaise),
          totalOutstandingInterestRupees: toRupees(totalOutstandingInterestPaise),
          interestToBePaidRupees: toRupees(totalOutstandingInterestPaise),
          outstandingInterestRupees: toRupees(totalOutstandingInterestPaise),
          outstandingPrincipalRupees: toRupees(totalOutstandingPrincipalPaise),
          totalOutstandingRupees: toRupees(totalOutstandingBalancePaise),
          lastDuePaidDate: latestDuePaidDate,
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
