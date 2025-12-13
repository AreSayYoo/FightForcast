import type { NextAuthOptions, Session } from "next-auth";
import NextAuth from "next-auth";
import GoogleProvider from "next-auth/providers/google";
import CredentialsProvider from "next-auth/providers/credentials";
import { PrismaAdapter } from "@next-auth/prisma-adapter";
import bcrypt from "bcryptjs";

import { prisma } from "@/lib/prisma";

const createGoogleProvider = () => {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    if (process.env.NODE_ENV !== "production") {
      console.warn(
        "Google OAuth provider disabled: set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to enable.",
      );
    }
    return null;
  }

  return GoogleProvider({ clientId, clientSecret });
};

const requiredSecret = () => {
  const secret = process.env.NEXTAUTH_SECRET;

  if (!secret) {
    const message = "Missing NEXTAUTH_SECRET environment variable.";
    if (process.env.NODE_ENV === "production") {
      throw new Error(message);
    }

    console.warn(
      `${message} Falling back to NextAuth's auto-generated development secret.`,
    );
  }

  return secret;
};

const googleProvider = createGoogleProvider();

export const authOptions: NextAuthOptions = {
  adapter: PrismaAdapter(prisma),
  providers: [
    ...(googleProvider ? [googleProvider] : []),
    CredentialsProvider({
      name: "Credentials",
      credentials: {
        email: { label: "Email", type: "text" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials) {
        if (!credentials?.email || !credentials?.password) {
          throw new Error("Missing email or password");
        }

        const user = await prisma.user.findUnique({
          where: { email: credentials.email },
          select: {
            id: true,
            name: true,
            email: true,
            password: true,
          },
        });

        if (!user?.password) {
          return null;
        }

        const isValid = await bcrypt.compare(
          credentials.password,
          user.password,
        );

        if (!isValid) {
          return null;
        }

        return {
          id: user.id,
          name: user.name,
          email: user.email,
        };
      },
    }),
  ],
  secret: requiredSecret(),
  session: {
    strategy: "jwt",
  },
  callbacks: {
    async jwt({ token, user, trigger, session }) {
      if (user) {
        token.sub = user.id;
        token.name = user.name ?? token.name;
        token.email = user.email ?? token.email;
      }

      if (trigger === "update" && session?.user?.name) {
        token.name = session.user.name;
      }

      return token;
    },
    async session({ session, token }) {
      const baseUser: Session["user"] =
        session.user ?? {
          id: "",
          name: null,
          email: null,
          image: null,
        };

      const userId = token.sub ?? baseUser.id;

      session.user = {
        ...baseUser,
        id: userId,
        name: token.name ?? baseUser.name ?? null,
        email: token.email ?? baseUser.email ?? null,
      };

      return session;
    },
  },
  pages: {
    signIn: "/login",
  },
  debug: process.env.NODE_ENV !== "production",
};

export default NextAuth(authOptions);
