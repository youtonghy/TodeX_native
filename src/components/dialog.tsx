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
 * A centred dialog on gluestack's AlertDialog: title, description, optional
 * body (an input, an error), and the actions in its footer. The backdrop and
 * Escape close it through `onClose`.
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
          <Heading size="md" className="flex-1">{title}</Heading>
        </AlertDialogHeader>
        {description || children ? (
          <AlertDialogBody scrollEnabled={false}>
            <View className="gap-3">
              {description ? <Text size="sm" className="text-muted-foreground">{description}</Text> : null}
              {children}
            </View>
          </AlertDialogBody>
        ) : null}
        <AlertDialogFooter>{actions}</AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
