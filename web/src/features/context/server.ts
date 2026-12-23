import { type PrismaContext } from "@/src/features/context/prisma";
import { type AuthorizationContext } from "@/src/features/auth/policy/types";

/** ServerContext is an authorized caller and the client its writes go through */
export type ServerContext = PrismaContext & AuthorizationContext;
