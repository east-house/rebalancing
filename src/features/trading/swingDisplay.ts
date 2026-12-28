/** Price formatting shared by the trading page's cards. */
export const price = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
