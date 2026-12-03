import { PublicAuthControls } from "./auth/public-auth-controls";
import { isMcpPreviewEnabled } from "@/features/inspiration/preview";
import { isToolsPreviewEnabled } from "@/features/tools/preview";
import {
  SiteNavbarClient,
  type NavbarPage,
} from "./site-navbar-client";

export function SiteNavbar({ page }: { page?: NavbarPage }) {
  return (
    <SiteNavbarClient
      page={page}
      showMcp={isMcpPreviewEnabled()}
      showTools={isToolsPreviewEnabled()}
      desktopAuth={<PublicAuthControls variant="desktop" />}
      mobileAuth={<PublicAuthControls variant="mobile" />}
    />
  );
}

