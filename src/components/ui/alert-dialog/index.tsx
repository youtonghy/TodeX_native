import React, { createContext, useContext, useMemo } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  View,
} from 'react-native';
import Animated, { Easing, FadeIn, FadeOut, ZoomIn } from 'react-native-reanimated';
import { withUniwind } from 'uniwind';
import { cx } from '../../../utils/cx';

type AlertDialogSize = 'xs' | 'sm' | 'md' | 'lg' | 'full';

type AlertDialogContextValue = {
  size: AlertDialogSize;
  onClose?: () => void;
  closeOnOverlayClick: boolean;
};

const AlertDialogContext = createContext<AlertDialogContextValue>({
  size: 'md',
  closeOnOverlayClick: true,
});

const CONTENT_SIZE: Record<AlertDialogSize, string> = {
  xs: 'w-[60%] max-w-[360px]',
  sm: 'w-[70%] max-w-[420px]',
  md: 'w-[85%] max-w-[480px]',
  lg: 'w-[90%] max-w-[640px]',
  full: 'w-full',
};

const StyledAnimatedPressable = withUniwind(Animated.createAnimatedComponent(Pressable));
const StyledAnimatedView = withUniwind(Animated.createAnimatedComponent(View));

export type AlertDialogProps = React.ComponentPropsWithoutRef<typeof View> & {
  className?: string;
  isOpen?: boolean;
  onClose?: () => void;
  size?: AlertDialogSize;
  closeOnOverlayClick?: boolean;
  avoidKeyboard?: boolean;
};

const AlertDialog = React.forwardRef<React.ComponentRef<typeof View>, AlertDialogProps>(
  function AlertDialog(
    {
      className,
      isOpen = false,
      onClose,
      size = 'md',
      closeOnOverlayClick = true,
      avoidKeyboard = false,
      children,
      ...props
    },
    ref
  ) {
    const ctxValue = useMemo<AlertDialogContextValue>(
      () => ({ size, onClose, closeOnOverlayClick }),
      [size, onClose, closeOnOverlayClick]
    );

    if (!isOpen) return null;

    const body = (
      <View
        ref={ref}
        className={cx('flex-1 items-center justify-center p-4', className)}
        {...props}
      >
        {children}
      </View>
    );

    return (
      <AlertDialogContext.Provider value={ctxValue}>
        <Modal
          transparent
          visible={isOpen}
          animationType="none"
          statusBarTranslucent
          onRequestClose={onClose}
        >
          {avoidKeyboard ? (
            <KeyboardAvoidingView
              behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
              className="flex-1"
            >
              {body}
            </KeyboardAvoidingView>
          ) : (
            body
          )}
        </Modal>
      </AlertDialogContext.Provider>
    );
  }
);

const AlertDialogBackdrop = React.forwardRef<
  React.ComponentRef<typeof Pressable>,
  React.ComponentPropsWithoutRef<typeof Pressable> & { className?: string }
>(function AlertDialogBackdrop({ className, onPress, ...props }, ref) {
  const { onClose, closeOnOverlayClick } = useContext(AlertDialogContext);
  return (
    <StyledAnimatedPressable
      ref={ref}
      entering={FadeIn.duration(180).easing(Easing.linear)}
      exiting={FadeOut.duration(150).easing(Easing.linear)}
      onPress={(event) => {
        onPress?.(event);
        if (closeOnOverlayClick) onClose?.();
      }}
      className={cx('absolute inset-0 bg-black/50 web:cursor-default', className)}
      {...props}
    />
  );
});

const AlertDialogContent = React.forwardRef<
  React.ComponentRef<typeof View>,
  React.ComponentPropsWithoutRef<typeof View> & { className?: string; size?: AlertDialogSize }
>(function AlertDialogContent({ className, size, ...props }, ref) {
  const { size: parentSize } = useContext(AlertDialogContext);
  return (
    <StyledAnimatedView
      ref={ref}
      entering={ZoomIn.duration(180).withInitialValues({ transform: [{ scale: 0.94 }] })}
      exiting={FadeOut.duration(140)}
      pointerEvents="auto"
      className={cx(
        'overflow-hidden rounded-2xl border border-separator-border bg-background-primary-default p-6 shadow-lg',
        CONTENT_SIZE[size ?? parentSize],
        className
      )}
      {...props}
    />
  );
});

const AlertDialogCloseButton = React.forwardRef<
  React.ComponentRef<typeof Pressable>,
  React.ComponentPropsWithoutRef<typeof Pressable> & { className?: string }
>(function AlertDialogCloseButton({ className, onPress, ...props }, ref) {
  const { onClose } = useContext(AlertDialogContext);
  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      onPress={(event) => {
        onPress?.(event);
        onClose?.();
      }}
      className={cx('z-10 rounded-lg p-2 active:bg-background-primary-hover', className)}
      {...props}
    />
  );
});

const AlertDialogHeader = React.forwardRef<
  React.ComponentRef<typeof View>,
  React.ComponentPropsWithoutRef<typeof View> & { className?: string }
>(function AlertDialogHeader({ className, ...props }, ref) {
  return (
    <View
      ref={ref}
      className={cx('flex-row items-center justify-between', className)}
      {...props}
    />
  );
});

const AlertDialogBody = React.forwardRef<
  React.ComponentRef<typeof ScrollView>,
  React.ComponentPropsWithoutRef<typeof ScrollView> & { className?: string }
>(function AlertDialogBody({ className, scrollEnabled = false, ...props }, ref) {
  return (
    <ScrollView
      ref={ref}
      scrollEnabled={scrollEnabled}
      className={cx(className)}
      {...props}
    />
  );
});

const AlertDialogFooter = React.forwardRef<
  React.ComponentRef<typeof View>,
  React.ComponentPropsWithoutRef<typeof View> & { className?: string }
>(function AlertDialogFooter({ className, ...props }, ref) {
  return (
    <View
      ref={ref}
      className={cx('flex-row items-center justify-end gap-2', className)}
      {...props}
    />
  );
});

AlertDialog.displayName = 'AlertDialog';
AlertDialogContent.displayName = 'AlertDialogContent';
AlertDialogCloseButton.displayName = 'AlertDialogCloseButton';
AlertDialogHeader.displayName = 'AlertDialogHeader';
AlertDialogFooter.displayName = 'AlertDialogFooter';
AlertDialogBody.displayName = 'AlertDialogBody';
AlertDialogBackdrop.displayName = 'AlertDialogBackdrop';

export {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogBody,
  AlertDialogCloseButton,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
};
