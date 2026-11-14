import React, { createContext, useContext, useMemo } from 'react';
import {
  KeyboardAvoidingView,
  Modal as RNModal,
  Platform,
  Pressable,
  ScrollView,
  View,
} from 'react-native';
import Animated, { Easing, FadeIn, FadeOut, ZoomIn } from 'react-native-reanimated';
import { withUniwind } from 'uniwind';
import { cx } from '../../../utils/cx';

type ModalSize = 'xs' | 'sm' | 'md' | 'lg' | 'full';

type ModalContextValue = {
  size: ModalSize;
  onClose?: () => void;
  closeOnOverlayClick: boolean;
};

const ModalContext = createContext<ModalContextValue>({
  size: 'md',
  closeOnOverlayClick: true,
});

const CONTENT_SIZE: Record<ModalSize, string> = {
  xs: 'w-[60%] max-w-[360px]',
  sm: 'w-[70%] max-w-[420px]',
  md: 'w-[85%] max-w-[510px]',
  lg: 'w-[90%] max-w-[640px]',
  full: 'w-full',
};

const StyledAnimatedPressable = withUniwind(Animated.createAnimatedComponent(Pressable));
const StyledAnimatedView = withUniwind(Animated.createAnimatedComponent(View));

export type ModalProps = React.ComponentPropsWithoutRef<typeof View> & {
  className?: string;
  isOpen?: boolean;
  onClose?: () => void;
  size?: ModalSize;
  closeOnOverlayClick?: boolean;
  avoidKeyboard?: boolean;
};

const Modal = React.forwardRef<React.ComponentRef<typeof View>, ModalProps>(
  function Modal(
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
    const ctxValue = useMemo<ModalContextValue>(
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
      <ModalContext.Provider value={ctxValue}>
        <RNModal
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
        </RNModal>
      </ModalContext.Provider>
    );
  }
);

const ModalBackdrop = React.forwardRef<
  React.ComponentRef<typeof Pressable>,
  React.ComponentPropsWithoutRef<typeof Pressable> & { className?: string }
>(function ModalBackdrop({ className, onPress, ...props }, ref) {
  const { onClose, closeOnOverlayClick } = useContext(ModalContext);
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

const ModalContent = React.forwardRef<
  React.ComponentRef<typeof View>,
  React.ComponentPropsWithoutRef<typeof View> & { className?: string; size?: ModalSize }
>(function ModalContent({ className, size, ...props }, ref) {
  const { size: parentSize } = useContext(ModalContext);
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

const ModalHeader = React.forwardRef<
  React.ComponentRef<typeof View>,
  React.ComponentPropsWithoutRef<typeof View> & { className?: string }
>(function ModalHeader({ className, ...props }, ref) {
  return (
    <View
      ref={ref}
      className={cx('flex-row items-center justify-between', className)}
      {...props}
    />
  );
});

const ModalBody = React.forwardRef<
  React.ComponentRef<typeof ScrollView>,
  React.ComponentPropsWithoutRef<typeof ScrollView> & { className?: string }
>(function ModalBody({ className, scrollEnabled = false, ...props }, ref) {
  return (
    <ScrollView
      ref={ref}
      scrollEnabled={scrollEnabled}
      className={cx('mt-2 mb-4', className)}
      {...props}
    />
  );
});

const ModalFooter = React.forwardRef<
  React.ComponentRef<typeof View>,
  React.ComponentPropsWithoutRef<typeof View> & { className?: string }
>(function ModalFooter({ className, ...props }, ref) {
  return (
    <View
      ref={ref}
      className={cx('flex-row items-center justify-end gap-2', className)}
      {...props}
    />
  );
});

const ModalCloseButton = React.forwardRef<
  React.ComponentRef<typeof Pressable>,
  React.ComponentPropsWithoutRef<typeof Pressable> & { className?: string }
>(function ModalCloseButton({ className, onPress, ...props }, ref) {
  const { onClose } = useContext(ModalContext);
  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      onPress={(event) => {
        onPress?.(event);
        onClose?.();
      }}
      className={cx('z-10 rounded-lg p-1.5 active:bg-background-primary-hover', className)}
      {...props}
    />
  );
});

Modal.displayName = 'Modal';
ModalBackdrop.displayName = 'ModalBackdrop';
ModalContent.displayName = 'ModalContent';
ModalHeader.displayName = 'ModalHeader';
ModalBody.displayName = 'ModalBody';
ModalFooter.displayName = 'ModalFooter';
ModalCloseButton.displayName = 'ModalCloseButton';

export {
  Modal,
  ModalBackdrop,
  ModalBody,
  ModalCloseButton,
  ModalContent,
  ModalFooter,
  ModalHeader,
};
