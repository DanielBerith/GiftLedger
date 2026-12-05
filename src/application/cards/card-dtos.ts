import type { Card, CardState, LedgerEntry, LedgerEntryState } from "../../domain/cards/card.js";
import { programmeWith, type Tx } from "../repositories.js";

export interface CardDto extends Omit<CardState, "version"> {
  programmeCode: string;
  balance: number;
}

export interface EntryDto extends LedgerEntryState {
  id: number;
  cardId: number;
}

export function cardDto(tx: Tx, card: Card): CardDto {
  const { version: _version, ...state } = card.state;
  return { ...state, id: card.id, programmeCode: programmeWith(tx, state.programmeId).code, balance: card.balance };
}

export function entryDto(card: Card, entry: LedgerEntry): EntryDto {
  return { id: entry.id, cardId: card.id, ...entry.state };
}
