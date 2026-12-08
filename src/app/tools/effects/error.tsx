"use client";

// The tool's own words when its page crashes while drawing (the site's error page speaks of the archive's posts).
// It belongs to the tool's route, not /tools: every page's navbar prefetches /tools, which would load it everywhere.
export default function ToolErrorPage({ reset }: { reset: () => void }) {
  return (
    <main className="flex min-h-[100dvh] flex-col items-center justify-center gap-4 bg-white px-6 text-center">
      <h1 className="text-xl font-medium">This tool stopped working.</h1>
      <p className="max-w-sm text-sm leading-relaxed text-[#666]">
        Something went wrong on this page. The design you were making is kept in this browser, so trying again picks it up. A picture of your own may need adding again.
      </p>
      <button
        type="button"
        onClick={reset}
        className="focus-ring rounded-full bg-black px-4 py-2 text-sm text-white hover:bg-[#222]"
      >
        Try again
      </button>
    </main>
  );
}
