exports.detectLeaks = ({ profit, expenses }) => {
  const totalExpenses = expenses.reduce((total, expense) => total + Number(expense.total || 0), 0);
  const margin = profit - totalExpenses;

  const alerts = [];

  if (margin < profit * 0.4)
    alerts.push("⚠️ High expenses reducing profit margin");

  const salary = expenses.find(e => e.expense_type === "salary");
  if (salary && Number(salary.total) > profit * 0.35)
    alerts.push("⚠️ Salary costs too high");

  return alerts;
};
