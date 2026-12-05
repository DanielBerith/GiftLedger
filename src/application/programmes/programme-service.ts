import { z } from "zod";
import { MaxAmount } from "../../domain/common/money.js";
import { Programme, type ProgrammeState } from "../../domain/programmes/programme.js";
import { ConflictError } from "../common/errors.js";
import { mapPage, type Paged } from "../common/paging.js";
import { code, integer, number, object, pagingShape, parse, query, text } from "../common/validation.js";
import { programmeWith, type AppUnitOfWork } from "../repositories.js";

const amount = () => number({ min: 0, max: MaxAmount, decimals: 2 });

const terms = {
  name: text(Programme.NameMaxLength),
  expiryMonths: integer(1, Programme.MaxExpiryMonths),
  minLoad: amount(),
  maxLoad: amount(),
  maxBalance: amount(),
  lowBalanceAt: number({ min: 0, minInclusive: true, max: MaxAmount, decimals: 2 }),
};

const programmeQuery = z.object({ search: query.text(), isActive: query.boolean(), ...pagingShape });

export type ProgrammeDto = Omit<ProgrammeState, "version">;

/** Card programmes and their limits. */
export class ProgrammeService {
  readonly #uow: AppUnitOfWork;

  constructor(uow: AppUnitOfWork) {
    this.#uow = uow;
  }

  list(input: unknown): Paged<ProgrammeDto> {
    const filter = parse(programmeQuery, input);
    return this.#uow.read((tx) => mapPage(tx.programmes.list(filter), programmeDto));
  }

  get(id: number): ProgrammeDto {
    return this.#uow.read((tx) => programmeDto(programmeWith(tx, id)));
  }

  create(actor: string, input: unknown): Promise<ProgrammeDto> {
    const request = parse(object({ code: code(Programme.CodeMaxLength), ...terms }), input);
    return this.#uow.write(actor, (tx) => {
      const programme = Programme.create(request.code, request);
      if (tx.programmes.codeTaken(programme.code)) {
        throw new ConflictError(`Programme code ${programme.code} is already in use.`);
      }
      tx.programmes.add(programme);
      tx.save();
      return programmeDto(programme);
    });
  }

  /** New limits apply to the next operation on every card of the programme; expiry dates already set stay. */
  change(actor: string, id: number, input: unknown): Promise<ProgrammeDto> {
    const request = parse(object(terms), input);
    return this.#change(actor, id, (programme) => programme.change(request));
  }

  setActive(actor: string, id: number, isActive: boolean): Promise<ProgrammeDto> {
    return this.#change(actor, id, (programme) => programme.setActive(isActive));
  }

  #change(actor: string, id: number, change: (programme: Programme) => void): Promise<ProgrammeDto> {
    return this.#uow.write(actor, (tx) => {
      const programme = programmeWith(tx, id);
      change(programme);
      return programmeDto(programme);
    });
  }
}

function programmeDto(programme: Programme): ProgrammeDto {
  const { version: _version, ...state } = programme.state;
  return { ...state, id: programme.id };
}
