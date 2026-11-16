import { Pressable, View } from 'react-native';
import { BottomSheet, BottomSheetTitle } from '../bottom-sheet';
import { Icon } from '../icon';
import { Text } from '../text';

/** One choice among a few, in a bottom sheet: the rows of a settings value (language, font size), the chosen one checked. */
export function OptionSheet<T extends string>({ title, value, options, onChange, onClose }: {
  title: string;
  value: T;
  options: readonly { id: T; label: string }[];
  onChange: (value: T) => void;
  /** Also how the sheet is open: it shows while \`title\` is set by its owner. */
  onClose: () => void;
}) {
  return (
    <BottomSheet isOpen onOpenChange={(open) => { if (!open) onClose(); }}>
      <BottomSheetTitle className="pb-1">{title}</BottomSheetTitle>
      <View className="overflow-hidden rounded-3xl border border-border">
        {options.map((option, index) => (
          <Pressable
            key={option.id}
            accessibilityRole="radio"
            accessibilityState={{ selected: option.id === value }}
            onPress={() => {
              if (option.id !== value) onChange(option.id);
              onClose();
            }}
            className={`min-h-12 flex-row items-center px-4 active:bg-surface ${index > 0 ? 'border-t border-border' : ''}`}
          >
            <Text className="flex-1">{option.label}</Text>
            {option.id === value ? <Icon name="checkmark" size={18} className="text-primary" /> : null}
          </Pressable>
        ))}
      </View>
    </BottomSheet>
  );
}
