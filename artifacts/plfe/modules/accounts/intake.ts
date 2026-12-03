import {createHash, randomUUID, timingSafeEqual} from "node:crypto";
import {z} from "zod";
import {db} from "@/lib/db";
import {AppError} from "@/lib/errors";
import {config} from "@/lib/config";
import type {Actor} from "@/modules/core/model";
import {recordRegistration} from "./visitors";

/** The one door the public website may knock on.
 *
 * A visitor filling the registration form on plfe.com.pk should end up in the
 * same visitor register the gate reads from, so that the person who typed their
 * number at home is found at the door by the same ticket. The website is a
 * separate program on a separate machine, so it cannot be trusted the way a
 * signed-in user is: it holds one shared key, and that key buys exactly one
 * action — registering a visitor for a named expo of a named company. It cannot
 * read anything, cannot admit anybody at the gate, and cannot touch the books.
 *
 * Everything else about a registration — the ticket, the repeat-registration
 * rule, the audit record — is the visitor module's, not this file's. */

const intakeSchema = z.object({
  company: z.string().trim().min(1).max(40),
  event: z.string().trim().min(1).max(40),
  name: z.string().trim().min(2).max(200),
  phone: z.string().trim().min(5).max(32),
  email: z.union([z.email(), z.literal("")]).nullish().transform(v => v || null),
  city: z.string().trim().max(120).nullish().transform(v => v || null),
  answers: z.record(z.string().max(120), z.string().max(200)).nullish().transform(v => v || null),
});

/** Compares two secrets without leaking their length or where they differ:
 * both are hashed first, so the comparison is always over equal-length bytes. */
function sameKey(given: string, expected: string) {
  const digest = (s: string) => createHash("sha256").update(s, "utf8").digest();
  return timingSafeEqual(digest(given), digest(expected));
}

/** The identity the website's registrations are recorded under. It exists only
 * so that every row has an author in the audit trail; it is created inactive
 * and with no usable password, so nobody can sign in as it and it holds no
 * permission in any company. */
const INTAKE_EMAIL = "website-intake@plfe.invalid";
async function intakeActor(tx: Parameters<typeof recordRegistration>[0]): Promise<Actor> {
  const existing = await tx.user.findFirst({where: {email: INTAKE_EMAIL}});
  if (existing) return existing;
  return tx.user.create({data: {
    id: randomUUID(), name: "Website registration", email: INTAKE_EMAIL,
    passwordHash: "no-login-website-intake", active: false, mustChangePassword: false,
  }});
}

/** Registers one visitor on behalf of the website. The caller supplies the key
 * exactly as the website sent it; an absent or wrong key is a 404, because a
 * door that answers "wrong key" tells a stranger that there is a door. */
export async function websiteIntake(key: string | null, payload: unknown) {
  const expected = config.websiteIntakeKey;
  if (!expected) throw new AppError(404, "Not found");
  if (!key || !sameKey(key, expected)) throw new AppError(404, "Not found");
  const data = intakeSchema.parse(payload);

  return db.$transaction(async tx => {
    const company = await tx.company.findFirst({
      where: {code: data.company, active: true, deletedAt: null}, select: {id: true},
    });
    if (!company) throw new AppError(404, "Company not found");
    const event = await tx.event.findFirst({
      where: {companyId: company.id, code: data.event, deletedAt: null}, select: {id: true},
    });
    if (!event) throw new AppError(404, "Expo not found in this company");

    const actor = await intakeActor(tx);
    const visitor = await recordRegistration(tx, actor, company.id, {
      eventId: event.id, name: data.name, phone: data.phone, email: data.email,
      city: data.city, answers: data.answers, source: "WEB",
    });
    // The website shows the ticket to the visitor; it gets nothing else back.
    return {ticket: visitor.ticket, alreadyRegistered: visitor.alreadyRegistered};
  }, {timeout: 20000});
}
