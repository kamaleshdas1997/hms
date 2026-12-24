import { z } from "zod";

export const PASSWORD_RULE = "Use at least 10 characters, with a letter and a number.";

const name = (label: string) =>
  z.string().trim().min(1, `Enter the ${label}.`).max(120, `The ${label} is too long.`);

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email("Enter a valid email address.").max(254, "The email address is too long."));

export const newPasswordSchema = z
  .string()
  .min(10, PASSWORD_RULE)
  .max(128, "Use at most 128 characters.")
  .regex(/\p{L}/u, PASSWORD_RULE)
  .regex(/\d/, PASSWORD_RULE);

export const newPersonSchema = z.object({ name: name("person's name"), email: emailSchema });
export type NewPerson = z.infer<typeof newPersonSchema>;

export const onboardHotelSchema = z.object({
  hotelName: name("hotel name"),
  planCode: z.string().min(1, "Choose a plan."),
  owner: z.discriminatedUnion("kind", [
    newPersonSchema.extend({ kind: z.literal("new") }),
    z.object({ kind: z.literal("existing"), userId: z.uuid("Choose an owner.") }),
  ]),
});
export type OnboardHotel = z.infer<typeof onboardHotelSchema>;
