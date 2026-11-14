import type { ReactNode } from 'react';
import { View } from 'react-native';
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogBody,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
} from './ui/alert-dialog';
import { Heading } from './ui/heading';
import { Text } from './ui/text';

/**
 * A centred BoardUI dialog: title, description, optional body (input, error),
 * and actions in the footer. Backdrop tap and Escape/Back dismiss via `onClose`.
 */
export function Dialog({ isOpen, onClose, title, description, children, actions }: {
  isOpen: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  actions: ReactNode;
}) {
  return (
    <AlertDialog isOpen={isOpen} onClose={onClose} size="md" avoidKeyboard>
      <AlertDialogBackdrop />
      <AlertDialogContent className="gap-4">
        <AlertDialogHeader>
          <Heading size="md" className="flex-1 text-title-3-semibold text-text-primary">
            {title}
          </Heading>
        </AlertDialogHeader>
        {description || children ? (
          <AlertDialogBody scrollEnabled={false}>
            <View className="gap-3">
              {description ? (
                <Text variant="body" tone="secondary">
                  {description}
                </Text>
              ) : null}
              {children}
            </View>
          </AlertDialogBody>
        ) : null}
        <AlertDialogFooter>{actions}</AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
