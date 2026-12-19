import { bands, LedgerError } from "./gigs.ts";
import type { BandSlug } from "./gigs.ts";
import type { Ledger } from "./ledger.ts";

export class Access {
  readonly headquarters: string;
  readonly admins: ReadonlySet<string>;
  private readonly ledger: Ledger;

  constructor(ledger: Ledger, headquarters: string, admins: ReadonlySet<string>) {
    this.ledger = ledger;
    this.headquarters = headquarters;
    this.admins = admins;
    if (!ledger.server(headquarters)?.active) ledger.registerServer(headquarters, "GigKeeper Headquarters");
  }

  writableBands(userId: string): BandSlug[] {
    return this.admins.has(userId) ? bands.map(({ slug }) => slug) : this.ledger.memberBands(userId);
  }

  canRead(guildId: string | null, userId: string): boolean {
    return guildId !== null && this.ledger.server(guildId)?.active === 1 && this.writableBands(userId).length > 0;
  }

  requireRead(guildId: string | null, userId: string): void {
    if (!this.canRead(guildId, userId)) {
      throw new LedgerError("🔒 Ledger access requires a band membership or administrator access in a registered server.");
    }
  }

  requireWrite(guildId: string | null, userId: string, ...slugs: BandSlug[]): void {
    this.requireRead(guildId, userId);
    const writable = this.writableBands(userId);
    if (!slugs.every((slug) => writable.includes(slug))) {
      throw new LedgerError("🔒 You can only change gigs for bands you belong to.");
    }
  }

  requireAdmin(guildId: string | null, userId: string): void {
    if (guildId !== this.headquarters || !this.admins.has(userId)) {
      throw new LedgerError("🔒 Administration is only available to global administrators at headquarters.");
    }
  }
}
