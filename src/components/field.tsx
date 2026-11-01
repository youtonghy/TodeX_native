import type { ReactNode } from 'react';
import {
  FormControl,
  FormControlError,
  FormControlErrorText,
  FormControlHelper,
  FormControlHelperText,
  FormControlLabel,
  FormControlLabelText,
} from './ui/form-control';

/**
 * A labelled form field on gluestack's FormControl: label, the control
 * (an `Input`, `Textarea`, …), a hint, and the error while there is one.
 */
export function Field({ label, hint, error, isRequired, isDisabled, className, children }: {
  label?: ReactNode;
  hint?: ReactNode;
  /** Shown, and marks the control invalid, while non-empty. */
  error?: string;
  isRequired?: boolean;
  isDisabled?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <FormControl isInvalid={Boolean(error)} isRequired={isRequired} isDisabled={isDisabled} className={className}>
      {label ? (
        <FormControlLabel>
          <FormControlLabelText className="text-sm">{label}</FormControlLabelText>
        </FormControlLabel>
      ) : null}
      {children}
      {hint ? (
        <FormControlHelper>
          <FormControlHelperText>{hint}</FormControlHelperText>
        </FormControlHelper>
      ) : null}
      <FormControlError>
        <FormControlErrorText>{error}</FormControlErrorText>
      </FormControlError>
    </FormControl>
  );
}
