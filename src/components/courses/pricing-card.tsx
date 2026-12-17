import { useState } from 'react'
import { CheckboxRow, Field, Input } from '#/components/ui'
import { currencySymbol, formatMoney, minorUnitDigits, moneyInputValue, parseMoneyInput } from '#/lib/money'
import type { BuilderData, BuilderUpdate } from './builder-data'
import { EditorSection } from './editor-section'
import { useDebouncedSave } from './save-status'
import { useCourseSave } from './use-course-save'

export function PricingSection({ data, update }: { data: BuilderData; update: BuilderUpdate }) {
  const { course, school } = data
  const { save, errors, setErrors } = useCourseSave(data, update)
  const [price, setPrice] = useState(() => moneyInputValue(course.priceAmount, course.currency))
  const priceSave = useDebouncedSave()
  const wholeUnitsOnly = minorUnitDigits(course.currency) === 0
  const amount = parseMoneyInput(price, course.currency) ?? course.priceAmount
  const hint =
    amount > 0
      ? `Students pay ${formatMoney(amount, course.currency)} once. Stripe's fees come out of each sale.`
      : 'Free. Anyone who signs in on your site can enrol.'

  return (
    <EditorSection id="course-pricing-heading" title="Pricing" description="How students get this course.">
      <div className="grid gap-5 @[34rem]:grid-cols-2 @[34rem]:gap-8">
        <Field label="One-off price" hint={hint} error={errors.priceAmount}>
          <Input
            prefix={currencySymbol(course.currency)}
            inputMode={wholeUnitsOnly ? 'numeric' : 'decimal'}
            autoComplete="off"
            value={price}
            onChange={(e) => {
              const value = e.target.value
              setPrice(value)
              const next = value.trim() === '' ? 0 : parseMoneyInput(value, course.currency)
              if (next === null) {
                priceSave.schedule(() => undefined)
                setErrors((x) => ({
                  ...x,
                  priceAmount: wholeUnitsOnly
                    ? 'Enter a whole price like 4900, or 0 for free.'
                    : 'Enter a price like 49 or 49.99, or 0 for free.',
                }))
                return
              }
              setErrors((x) => ({ ...x, priceAmount: '' }))
              priceSave.schedule(() => void save({ priceAmount: next }))
            }}
            onBlur={priceSave.flush}
          />
        </Field>
        <div className="@[34rem]:pt-6">
          <CheckboxRow
            label="Include in All access"
            hint="Subscribers watch it at no extra cost"
            checked={course.includedInAllAccess}
            onCheckedChange={(checked) => void save({ includedInAllAccess: checked === true })}
          />
          {errors.includedInAllAccess ? (
            <p className="m-0 text-[13px] font-medium text-danger">{errors.includedInAllAccess}</p>
          ) : null}
        </div>
      </div>
      {amount > 0 && !school.paymentsReady ? (
        <p className="m-0 rounded-md bg-warning-soft px-3 py-2.5 text-[13px] text-warning-strong">
          Payments are not set up yet. Set STRIPE_SECRET_KEY on the server before you sell this course.
        </p>
      ) : null}
    </EditorSection>
  )
}
