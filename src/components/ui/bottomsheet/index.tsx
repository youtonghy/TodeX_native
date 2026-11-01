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
import { tva } from '@gluestack-ui/utils/nativewind-utils';
import React, { useCallback, useEffect, useRef } from 'react';
import { Text, type TextInputProps, type TextProps } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCSSVariable, withUniwind } from 'uniwind';

// TodeX: a controlled sheet over @gorhom/bottom-sheet's modal, in the generated
// BottomSheet's styles. The generated component (alpha) kept its own open state,
// rendered the sheet inside a gluestack Overlay without the modal provider and
// silenced its type errors; the app opens sheets from state (`isOpen` /
// `onOpenChange`), which is what this keeps. `GluestackUIProvider` supplies the
// `BottomSheetModalProvider`.

const bottomSheetContentStyle = tva({
  base: 'px-4 pt-1 gap-2',
});

const bottomSheetTitleStyle = tva({
  base: 'text-foreground font-semibold text-lg',
});

const bottomSheetTextInputStyle = tva({
  base: 'min-h-9 w-full rounded-md border border-border dark:bg-input/30 bg-transparent px-3 py-1 text-foreground text-sm font-normal web:outline-none',
});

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

function BottomSheet({ isOpen, onOpenChange, className, children, enableDynamicSizing = true, ...props }: IBottomSheetProps) {
  const sheet = useRef<BottomSheetModal>(null);
  const insets = useSafeAreaInsets();
  const [background, border, handle] = useCSSVariable(['--color-background', '--color-border', '--color-muted-foreground']);

  // Whether the modal is presented: dismissing one that never was leaves
  // gorhom's modal unable to present afterwards.
  const presented = useRef(false);
  useEffect(() => {
    if (isOpen && !presented.current) {
      presented.current = true;
      sheet.current?.present();
    } else if (!isOpen && presented.current) {
      sheet.current?.dismiss();
    }
  }, [isOpen]);

  // Called once the sheet is gone, whether it was dragged down, the backdrop
  // pressed, or `isOpen` turned false.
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
      backgroundStyle={{ backgroundColor: typeof background === 'string' ? background : undefined, borderColor: typeof border === 'string' ? border : undefined, borderWidth: 1 }}
      handleIndicatorStyle={{ backgroundColor: typeof handle === 'string' ? handle : undefined }}
    >
      <StyledBottomSheetView className={bottomSheetContentStyle({ class: className })} style={{ paddingBottom: insets.bottom + 16 }}>
        {children}
      </StyledBottomSheetView>
    </BottomSheetModal>
  );
}

function BottomSheetTitle({ className, ...props }: TextProps & { className?: string }) {
  return <Text role="heading" accessibilityRole="header" {...props} className={bottomSheetTitleStyle({ class: className })} />;
}

const StyledBottomSheetTextInput = withUniwind(GorhomBottomSheetTextInput);

/** A text input that moves the sheet above the keyboard while it is focused. */
function BottomSheetTextInput({ className, ...props }: TextInputProps & { className?: string }) {
  return <StyledBottomSheetTextInput placeholderTextColorClassName="accent-muted-foreground" maxFontSizeMultiplier={2} {...props} className={bottomSheetTextInputStyle({ class: className })} />;
}

export { BottomSheet, BottomSheetScrollView, BottomSheetTextInput, BottomSheetTitle };
