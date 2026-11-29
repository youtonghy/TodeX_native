import {
  BottomSheetBackdrop,
  BottomSheetModal,
  BottomSheetScrollView,
  BottomSheetTextInput as GorhomBottomSheetTextInput,
  BottomSheetView,
  type BottomSheetBackdropProps,
  type BottomSheetBackgroundProps,
  type BottomSheetModalProps,
} from '@gorhom/bottom-sheet';
import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import { Text, View, type TextInputProps, type TextProps } from 'react-native';
import { ReduceMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useResolveClassNames, useUniwind, withUniwind } from 'uniwind';
import { EASE_OUT } from '@todex/beui/beui/styles/motion';

// A controlled sheet over @gorhom/bottom-sheet's modal, drawn the way beUI
// Pro's sheets are (model picker, comments): a rounded top over a dimmed
// backdrop, a short pill handle, and a quick ease-out rise that lands without
// drifting. The app opens sheets from state (`isOpen` / `onOpenChange`);
// AppProviders supplies the `BottomSheetModalProvider`.

const RISE = { duration: 320, easing: EASE_OUT, reduceMotion: ReduceMotion.System };

type BottomSheetProps = Pick<
  BottomSheetModalProps,
  'snapPoints' | 'enableContentPanningGesture' | 'keyboardBehavior' | 'enableDynamicSizing' | 'maxDynamicContentSize'
> & {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  className?: string;
  children?: ReactNode;
};

const StyledBottomSheetView = withUniwind(BottomSheetView);

function Backdrop(props: BottomSheetBackdropProps) {
  return <BottomSheetBackdrop {...props} appearsOnIndex={0} disappearsOnIndex={-1} opacity={0.45} pressBehavior="close" />;
}

function Background({ style }: BottomSheetBackgroundProps) {
  return <View pointerEvents="none" style={style} className="rounded-t-4xl border-x border-t border-border bg-background" />;
}

function Handle() {
  return (
    <View className="items-center pb-1 pt-2.5">
      <View className="h-1.5 w-10 rounded-full bg-border-strong" />
    </View>
  );
}

export function BottomSheet({ isOpen, onOpenChange, className, children, enableDynamicSizing = true, ...props }: BottomSheetProps) {
  const sheet = useRef<BottomSheetModal>(null);
  const insets = useSafeAreaInsets();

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
      animationConfigs={RISE}
      onDismiss={onDismiss}
      backdropComponent={Backdrop}
      backgroundComponent={Background}
      handleComponent={Handle}
      accessibilityViewIsModal
    >
      <StyledBottomSheetView className={`gap-2 px-5 pt-1 ${className ?? ''}`} style={{ paddingBottom: insets.bottom + 16 }}>
        {children}
      </StyledBottomSheetView>
    </BottomSheetModal>
  );
}

export function BottomSheetTitle({ className, ...props }: TextProps & { className?: string }) {
  return <Text role="heading" accessibilityRole="header" {...props} className={`text-lg font-semibold text-foreground ${className ?? ''}`} />;
}

const StyledBottomSheetTextInput = withUniwind(GorhomBottomSheetTextInput);

/** A text input in beUI's field style that moves the sheet above the keyboard while it is focused. */
export function BottomSheetTextInput({ className, ...props }: TextInputProps & { className?: string }) {
  const { theme } = useUniwind();
  const { color: placeholder } = useResolveClassNames('text-muted/60');
  return (
    <StyledBottomSheetTextInput
      placeholderTextColor={placeholder}
      keyboardAppearance={theme}
      maxFontSizeMultiplier={2}
      {...props}
      className={`min-h-11 w-full rounded-full border border-border-strong bg-transparent px-3.5 py-2 text-base text-foreground ${className ?? ''}`}
    />
  );
}

export { BottomSheetScrollView };
