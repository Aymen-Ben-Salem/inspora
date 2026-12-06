import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { parse } from "dotenv";
import {
  SPONSORSHIP_CONFIGURATION_KEYS,
  validatePreviewSponsorshipEnvironment,
} from "./sponsorship-environment";

import {
  ANALYTICS_RUNTIME_CONFIGURATION_KEYS,
  validatePreviewAnalytics,
  verifyPreviewAnalyticsProject,
} from "../../src/analytics/preview-configuration";

import {
  APPROVED_ENVIRONMENT_FINGERPRINTS,
  assertEnvironmentFingerprint,
  type EnvironmentFingerprint,
} from "./environment-fingerprint";

const CLERK_CONFIGURATION_KEYS = [
  "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY",
  "CLERK_SECRET_KEY",
  "CLERK_WEBHOOK_SIGNING_SECRET",
  "ADMIN_USER_IDS",
  "NEXT_PUBLIC_CLERK_SIGN_IN_URL",
  "NEXT_PUBLIC_CLERK_SIGN_UP_URL",
  "NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL",
  "NEXT_PUBLIC_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL",
  "NEXT_PUBLIC_CLERK_SIGN_IN_FORCE_REDIRECT_URL",
  "NEXT_PUBLIC_CLERK_SIGN_UP_FORCE_REDIRECT_URL",
] as const;

const PREVIEW_CONFIGURATION_KEYS = [
  "DATA_ENVIRONMENT",
  "DATABASE_URL",
  "DATABASE_URL_UNPOOLED",
  "X_API_BEARER_TOKEN",
  "R2_ACCOUNT_ID",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "R2_BUCKET_NAME",
  "R2_PUBLIC_BASE_URL",
  "R2_SUBMISSIONS_BUCKET_NAME",
] as const;

type EnvironmentReader = (path: string) => string;

export type PreviewBuildCommand = {
  executable: string;
  args: string[];
  cwd: string;
  environment: NodeJS.ProcessEnv;
};

export type PreviewBuildOptions = {
  cwd?: string;
  baseEnvironment?: NodeJS.ProcessEnv;
  approvedFingerprint?: EnvironmentFingerprint;
  readFile?: EnvironmentReader;
  runCommand?: (command: PreviewBuildCommand) => Promise<void>;
};

function required(
  values: Record<string, string>,
  name: string,
  source: string,
) {
  const value = values[name]?.trim();
  if (!value) throw new Error(`${name} is missing from ${source}.`);
  return value;
}

function copyOwnedValues(
  target: NodeJS.ProcessEnv,
  source: Record<string, string>,
  keys: readonly string[],
) {
  for (const key of keys) {
    delete target[key];
    if (Object.hasOwn(source, key)) target[key] = source[key];
  }
}

export function resolvePreviewBuildEnvironment(
  options: Omit<PreviewBuildOptions, "runCommand"> = {},
) {
  const cwd = options.cwd ?? process.cwd();
  const readFile =
    options.readFile ?? ((path: string) => readFileSync(path, "utf8"));
  const preview = parse(readFile(resolve(cwd, ".env.preview.local")));
  const environment = { ...(options.baseEnvironment ?? process.env) };
  // Management-only live credentials must never reach a Preview child process.
  environment.STRIPE_PREPARATION_SECRET_KEY = "";
  const explicitPreviewClerk = [
    "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY",
    "CLERK_SECRET_KEY",
  ].some((key) => Object.hasOwn(preview, key));
  const clerkSource = explicitPreviewClerk ? ".env.preview.local" : ".env.local";
  const clerk = explicitPreviewClerk
    ? preview
    : parse(readFile(resolve(cwd, clerkSource)));

  const clerkPublishableKey = required(
    clerk,
    "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY",
    clerkSource,
  );
  const clerkSecretKey = required(
    clerk,
    "CLERK_SECRET_KEY",
    clerkSource,
  );
  if (
    !clerkPublishableKey.startsWith("pk_test_") ||
    !clerkSecretKey.startsWith("sk_test_")
  ) {
    throw new Error(
      `The guarded Preview build requires test Clerk keys from ${clerkSource}.`,
    );
  }
  // Empty values also block Next dotenv from restoring Development auth values.
  for (const key of CLERK_CONFIGURATION_KEYS)
    environment[key] = clerk[key]?.trim() ?? "";
  copyOwnedValues(environment, preview, PREVIEW_CONFIGURATION_KEYS);
  validatePreviewAnalytics(preview);
  validatePreviewSponsorshipEnvironment({ ...preview, VERCEL_ENV: environment.VERCEL_ENV });
  for (const key of SPONSORSHIP_CONFIGURATION_KEYS)
    environment[key] = preview[key]?.trim() ?? "";
  // Empty strings prevent Next dotenv loading from resurrecting .env.local values.
  for (const key of ANALYTICS_RUNTIME_CONFIGURATION_KEYS)
    environment[key] = preview[key]?.trim() ?? "";

  const blockerPath = resolve(
    cwd,
    "scripts",
    "block-production-environment.cjs",
  );
  const existingNodeOptions = environment.NODE_OPTIONS?.trim();
  environment.NODE_OPTIONS = [
    existingNodeOptions,
    `--require=${JSON.stringify(blockerPath)}`,
  ]
    .filter(Boolean)
    .join(" ");

  assertEnvironmentFingerprint(
    {
      dataEnvironment: required(
        preview,
        "DATA_ENVIRONMENT",
        ".env.preview.local",
      ),
      databaseUrl: required(preview, "DATABASE_URL", ".env.preview.local"),
      databaseUrlUnpooled: required(
        preview,
        "DATABASE_URL_UNPOOLED",
        ".env.preview.local",
      ),
      r2BucketName: required(preview, "R2_BUCKET_NAME", ".env.preview.local"),
      r2PublicBaseUrl: required(
        preview,
        "R2_PUBLIC_BASE_URL",
        ".env.preview.local",
      ),
      r2SubmissionsBucketName: required(
        preview,
        "R2_SUBMISSIONS_BUCKET_NAME",
        ".env.preview.local",
      ),
    },
    options.approvedFingerprint ?? APPROVED_ENVIRONMENT_FINGERPRINTS.preview,
  );

  return environment;
}

export function previewBuildCommands(
  cwd: string,
  environment: NodeJS.ProcessEnv,
): PreviewBuildCommand[] {
  return [
    {
      executable: process.execPath,
      args: [
        resolve(cwd, "scripts", "prepare-sitemap.mjs"),
      ],
      cwd,
      environment,
    },
    {
      executable: process.execPath,
      args: [
        resolve(cwd, "scripts", "build-tools-bundles.mjs"),
      ],
      cwd,
      environment,
    },
    {
      executable: process.execPath,
      args: [
        resolve(cwd, "node_modules", "next", "dist", "bin", "next"),
        "build",
      ],
      cwd,
      environment,
    },
  ];
}

async function executeCommand(command: PreviewBuildCommand) {
  await new Promise<void>((resolveCommand, rejectCommand) => {
    const child = spawn(command.executable, command.args, {
      cwd: command.cwd,
      env: command.environment,
      stdio: "inherit",
      windowsHide: true,
    });
    child.once("error", rejectCommand);
    child.once("exit", (code, signal) => {
      if (code === 0) {
        resolveCommand();
        return;
      }
      rejectCommand(
        new Error(
          `Preview build command failed (${signal ? `signal ${signal}` : `exit ${code ?? "unknown"}`}).`,
        ),
      );
    });
  });
}

export async function runPreviewBuild(options: PreviewBuildOptions = {}) {
  const cwd = options.cwd ?? process.cwd();
  const environment = resolvePreviewBuildEnvironment(options);
  const runCommand = options.runCommand ?? executeCommand;
  await verifyPreviewAnalyticsProject(environment);

  for (const command of previewBuildCommands(cwd, environment)) {
    await runCommand(command);
  }
}
