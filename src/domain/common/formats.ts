const amountFormat = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const Formats = {
  amount(value: number): string {
    return amountFormat.format(value);
  },
};
