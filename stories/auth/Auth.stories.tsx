import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import LoginPage from "@/app/login/page";
import SignupPage from "@/app/signup/page";
import CoupleLoginPage from "@/app/couple/login/page";
import LinkExpiredPage from "@/app/auth/link-expired/page";
import ResetPasswordPage from "@/app/reset-password/page";
import { AdminLogin } from "@/components/admin/AdminLogin";
import { AdminTwoFactor } from "@/components/admin/AdminTwoFactor";
import { FirstLoginPassword } from "@/components/venue/onboarding/FirstLoginPassword";
import { AuthScreen } from "@/components/auth/AuthScreen";
import { ForgotPasswordForm } from "@/components/auth/ForgotPasswordForm";
import { Suspense } from "react";

const meta: Meta = {
  title: "Најава и пристап/Страни",
  parameters: { nextjs: { navigation: { pathname: "/login" } } },
};
export default meta;

type Story = StoryObj;

export const VenueLogin: Story = {
  name: "Најава — локал (/login)",
  render: () => <LoginPage />,
};

export const VenueLoginPhone: Story = {
  name: "Најава — локал на телефон",
  render: () => <LoginPage />,
};

export const ForgotPassword: Story = {
  name: "Заборавена лозинка",
  render: () => (
    <ForgotPasswordForm
      eyebrow="Панел за управување"
      tagline="Управувајте со вашиот локал и настаните — сè на едно место."
      onBack={() => {}}
    />
  ),
};

export const DemoRequest: Story = {
  name: "Побарај демо (/signup)",
  render: () => <SignupPage />,
};

export const CoupleLogin: Story = {
  name: "Најава — пар (/couple/login)",
  render: () => (
    <Suspense fallback={null}>
      <CoupleLoginPage searchParams={Promise.resolve({})} />
    </Suspense>
  ),
};

export const CoupleLoginClosed: Story = {
  name: "Најава — пар (затворен настан)",
  render: () => (
    <Suspense fallback={null}>
      <CoupleLoginPage searchParams={Promise.resolve({ reason: "closed" })} />
    </Suspense>
  ),
};

export const AdminLoginStory: Story = {
  name: "Најава — админ (/admin/login)",
  render: () => <AdminLogin />,
};

export const AdminTwoFactorStory: Story = {
  name: "Двостепена најава (/admin/two-factor)",
  render: () => <AdminTwoFactor enrolled={true} />,
};

export const FirstPassword: Story = {
  name: "Прва лозинка (/admin/first-password)",
  render: () => (
    <FirstLoginPassword
      admin={{
        save: async () => ({ ok: false, error: "Во Storybook нема сервер: ова е само приказ." }),
        next: "/admin",
        loginPath: "/admin/login",
      }}
    />
  ),
};

export const VenueFirstPassword: Story = {
  name: "Прва лозинка — локал",
  render: () => <FirstLoginPassword />,
};

export const ResetPassword: Story = {
  name: "Нова лозинка (/reset-password)",
  render: () => <ResetPasswordPage />,
};

export const LinkExpired: Story = {
  name: "Истечен линк (/auth/link-expired)",
  render: () => <LinkExpiredPage />,
};

export const EmptyAuthScreen: Story = {
  name: "Празен AuthScreen (основа)",
  render: () => (
    <AuthScreen
      eyebrow="Панел за управување"
      tagline="Управувајте со вашиот локал и настаните — сè на едно место."
      title="Наслов на форма"
      subtitle="Краток опис под насловот."
    >
      <p className="auth-status">Овде стои содржината на формата.</p>
    </AuthScreen>
  ),
};
