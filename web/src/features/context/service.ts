import { type PrismaContext } from "@/src/features/context/prisma";
import { type AuthorizationContext } from "@/src/features/auth/policy/types";

/** ServiceContext is an authorized caller and the client its writes go through */
export type ServiceContext = PrismaContext & AuthorizationContext;
