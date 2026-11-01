import { SafeAreaView as BaseSafeAreaView } from 'react-native-safe-area-context';
import { withUniwind } from 'uniwind';

/** `react-native-safe-area-context`'s view with `className` support (Uniwind only maps React Native's own). */
export const SafeAreaView = withUniwind(BaseSafeAreaView);
