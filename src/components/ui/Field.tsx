import { forwardRef, useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react'
import { cn } from '@/lib/cn'

const control =
  'w-full rounded-lg border border-line bg-white px-3 text-sm text-ink placeholder:text-gray-400 ' +
  'focus:border-ink focus:outline-none focus:ring-2 focus:ring-brand/60 disabled:bg-mist disabled:text-gray-500 ' +
  'aria-[invalid=true]:border-red-500 aria-[invalid=true]:ring-red-200'

interface FieldShellProps {
  label: string
  error?: string | undefined
  hint?: ReactNode
  required?: boolean | undefined
  children: (id: string, describedBy: string | undefined) => ReactNode
  className?: string | undefined
}

export function FieldShell({ label, error, hint, required, children, className }: FieldShellProps) {
  const id = useId()
  const descId = error || hint ? `${id}-desc` : undefined
  return (
    <div className={cn('space-y-1.5', className)}>
      <label htmlFor={id} className="block text-sm font-medium text-graphite">
        {label}
        {required && <span className="ml-0.5 text-red-600" aria-hidden="true">*</span>}
      </label>
      {children(id, descId)}
      {error ? (
        <p id={descId} className="text-xs font-medium text-red-600">{error}</p>
      ) : hint ? (
        <p id={descId} className="text-xs text-gray-500">{hint}</p>
      ) : null}
    </div>
  )
}

export interface TextFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string
  error?: string | undefined
  hint?: ReactNode
  containerClassName?: string
}

export const TextField = forwardRef<HTMLInputElement, TextFieldProps>(function TextField(
  { label, error, hint, required, className, containerClassName, ...rest },
  ref,
) {
  return (
    <FieldShell label={label} error={error} hint={hint} required={required} className={containerClassName}>
      {(id, descId) => (
        <input
          ref={ref}
          id={id}
          aria-invalid={error ? true : undefined}
          aria-describedby={descId}
          aria-required={required || undefined}
          className={cn(control, 'h-10', className)}
          {...rest}
        />
      )}
    </FieldShell>
  )
})

export interface SelectFieldProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label: string
  error?: string | undefined
  hint?: ReactNode
  containerClassName?: string
}

export const SelectField = forwardRef<HTMLSelectElement, SelectFieldProps>(function SelectField(
  { label, error, hint, required, className, containerClassName, children, ...rest },
  ref,
) {
  return (
    <FieldShell label={label} error={error} hint={hint} required={required} className={containerClassName}>
      {(id, descId) => (
        <select
          ref={ref}
          id={id}
          aria-invalid={error ? true : undefined}
          aria-describedby={descId}
          className={cn(control, 'h-10 pr-8', className)}
          {...rest}
        >
          {children}
        </select>
      )}
    </FieldShell>
  )
})

export interface TextAreaFieldProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label: string
  error?: string | undefined
  hint?: ReactNode
  containerClassName?: string
}

export const TextAreaField = forwardRef<HTMLTextAreaElement, TextAreaFieldProps>(function TextAreaField(
  { label, error, hint, required, className, containerClassName, ...rest },
  ref,
) {
  return (
    <FieldShell label={label} error={error} hint={hint} required={required} className={containerClassName}>
      {(id, descId) => (
        <textarea
          ref={ref}
          id={id}
          aria-invalid={error ? true : undefined}
          aria-describedby={descId}
          className={cn(control, 'min-h-20 py-2', className)}
          {...rest}
        />
      )}
    </FieldShell>
  )
})
