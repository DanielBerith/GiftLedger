/** Where new card codes come from. */
export interface CardNumbers {
  /** 15 digits that no one can guess; the card code adds a check digit. */
  next(): string;
}
