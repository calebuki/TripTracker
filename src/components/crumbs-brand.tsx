import { cn } from "@/lib/utils";

export function CrumbsBrand({ className }: { className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      alt="Crumbs"
      className={cn("block h-11 w-auto select-none sm:h-14", className)}
      height={241}
      src="/art/crumbs-logo.webp"
      width={1024}
    />
  );
}

export function CrumbsWordmark({ className }: { className?: string }) {
  return (
    <span className={cn("crumbs-wordmark text-[2rem]", className)}>
      crumbs
      <span aria-hidden className="crumbs-wordmark-stop" />
    </span>
  );
}
