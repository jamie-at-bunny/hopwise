import { createFileRoute } from '@tanstack/react-router'
import { SignOutPage } from '#/components/auth/sign-out-page'

export const Route = createFileRoute('/_site/sign-out')({
  staticData: { storefrontShell: false },
  component: SignOutPage,
})
