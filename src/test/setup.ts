// Native modules Jest cannot load: replaced with their libraries' own mocks.
jest.mock('@react-native-async-storage/async-storage', () => jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'));
