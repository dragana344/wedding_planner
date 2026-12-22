import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { LegalPage } from "@/components/legal/LegalPage";
import { getPrivacyPolicy } from "@/lib/legal/privacy";
import { getTerms } from "@/lib/legal/terms";
import { getDpa } from "@/lib/legal/dpa";

const meta: Meta = {
  title: "Правни документи/Страни",
  parameters: { nextjs: { navigation: { pathname: "/privacy" } } },
};
export default meta;

type Story = StoryObj;

export const PrivacyMk: Story = {
  name: "Приватност (/privacy)",
  render: () => <LegalPage doc={getPrivacyPolicy("mk")} alternateHref="/en/privacy" />,
};

export const TermsMk: Story = {
  name: "Услови (/terms)",
  render: () => <LegalPage doc={getTerms("mk")} alternateHref="/en/terms" />,
};

export const DpaMk: Story = {
  name: "DPA (/dpa)",
  render: () => <LegalPage doc={getDpa("mk")} alternateHref="/en/dpa" />,
};

export const PrivacyEn: Story = {
  name: "Privacy (/en/privacy)",
  render: () => <LegalPage doc={getPrivacyPolicy("en")} alternateHref="/privacy" />,
};

export const TermsEn: Story = {
  name: "Terms (/en/terms)",
  render: () => <LegalPage doc={getTerms("en")} alternateHref="/terms" />,
};

export const DpaEn: Story = {
  name: "DPA (/en/dpa)",
  render: () => <LegalPage doc={getDpa("en")} alternateHref="/dpa" />,
};
