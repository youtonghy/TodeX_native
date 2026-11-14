'use client';
import {
  BottomSheetBackdrop,
  BottomSheetModal,
  BottomSheetScrollView,
  BottomSheetTextInput as GorhomBottomSheetTextInput,
  BottomSheetView,
  type BottomSheetBackdropProps,
  type BottomSheetModalProps,
} from '@gorhom/bottom-sheet';
import React, { useCallback, useEffect, useRef } from 'react';
import { Text, type TextInputProps, type TextProps } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCSSVariable, withUniwind } from 'uniwind';
import { cx } from '../../../utils/cx';

// Controlled bottom sheet over @gorhom/bottom-sheet's modal, styled with
// BoardUI surface, border, handle indicator and typography tokens.

type IBottomSheetProps = Pick<
  BottomSheetModalProps,
  'snapPoints' | 'enableContentPanningGesture' | 'keyboardBehavior' | 'enableDynamicSizing' | 'maxDynamicContentSize'
> & {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  className?: string;
  children?: React.ReactNode;
};

const StyledBottomSheetView = withUniwind(BottomSheetView);

function Backdrop(props: BottomSheetBackdropProps) {
  return <BottomSheetBackdrop {...props} appearsOnIndex={0} disappearsOnIndex={-1} opacity={0.5} pressBehavior="close" />;
}

function BottomSheet({
  isOpen,
  onOpenChange,
  className,
  children,
  enableDynamicSizing = true,
  ...props
}: IBottomSheetProps) {
  const sheet = useRef<BottomSheetModal>(null);
  const insets = useSafeAreaInsets();
  const [background, border, handle] = useCSSVariable([
    '--color-background-primary-default',
    '--color-separator-border',
    '--color-foreground-icon-tertiary',
  ]);

  // Tracks whether the modal has been presented so closed initial mounts never call dismiss().
  const presented = useRef(false);
  useEffect(() => {
    if (isOpen && !presented.current) {
      presented.current = true;
      sheet.current?.present();
    } else if (!isOpen && presented.current) {
      sheet.current?.dismiss();
    }
  }, [isOpen]);

  const onDismiss = useCallback(() => {
    presented.current = false;
    onOpenChange(false);
  }, [onOpenChange]);

  return (
    <BottomSheetModal
      ref={sheet}
      {...props}
      enableDynamicSizing={enableDynamicSizing}
      enablePanDownToClose
      keyboardBlurBehavior="restore"
      android_keyboardInputMode="adjustResize"
      onDismiss={onDismiss}
      backdropComponent={Backdrop}
      backgroundStyle={{
        backgroundColor: typeof background === 'string' ? background : undefined,
        borderColor: typeof border === 'string' ? border : undefined,
        borderWidth: 1,
      }}
      handleIndicatorStyle={{
        backgroundColor: typeof handle === 'string' ? handle : undefined,
        width: 36,
      }}
    >
      <StyledBottomSheetView
        className={cx('gap-2 px-4 pt-1', className)}
        style={{ paddingBottom: insets.bottom + 16 }}
      >
        {children}
      </StyledBottomSheetView>
    </BottomSheetModal>
  );
}

function BottomSheetTitle({ className, ...props }: TextProps & { className?: string }) {
  return (
    <Text
      role="heading"
      accessibilityRole="header"
      maxFontSizeMultiplier={2}
      {...props}
      className={cx('text-title-3-semibold text-text-primary', className)}
    />
  );
}

const StyledBottomSheetTextInput = withUniwind(GorhomBottomSheetTextInput);

/** A text input that moves the sheet above the keyboard while focused. */
function BottomSheetTextInput({ className, ...props }: TextInputProps & { className?: string }) {
  return (
    <StyledBottomSheetTextInput
      placeholderTextColorClassName="accent-text-placeholder"
      maxFontSizeMultiplier={2}
      {...props}
      className={cx(
        'min-h-9 w-full rounded-lg border border-border-button-default bg-background-primary-default px-3 py-1 text-body-regular text-text-primary shadow-2xs web:outline-none',
        className
      )}
    />
  );
}

export { BottomSheet, BottomSheetScrollView, BottomSheetTextInput, BottomSheetTitle };
