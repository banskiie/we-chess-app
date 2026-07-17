import { Tabs } from 'expo-router';
import { View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { C, F } from '@/theme';

type IoniconsName = React.ComponentProps<typeof Ionicons>['name'];

// Icons are drawn at different sizes (28/26/24) per tab; without a common
// box they align by their differently-sized tops instead of their centers,
// making the row look uneven. Every tab's icon renders inside this so they
// share one vertical center regardless of the glyph's own size.
function TabIcon({ children }: { children: React.ReactNode }) {
  return <View style={{ height: 28, alignItems: 'center', justifyContent: 'center' }}>{children}</View>;
}

export default function TabsLayout() {
  // A fixed tabBarStyle.height opts the bar out of react-navigation's own
  // safe-area handling, so without this it sits UNDER Android's 3-button
  // nav bar (or gets clipped) since edge-to-edge draws the app behind system
  // bars. Add the real bottom inset on top of the fixed content height
  // instead of guessing a padding value that only happens to work on one
  // nav mode (gesture vs. 3-button) or one platform. Floored at 24 so there's
  // still a visible gap above the system bar even where the reported inset
  // comes back smaller than the 3-button nav actually needs.
  const insets = useSafeAreaInsets();
  const bottomInset = Math.max(insets.bottom, 24);

  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: C.accent,
        tabBarInactiveTintColor: C.subtext,
        tabBarStyle: {
          height: 66 + bottomInset,
          paddingBottom: bottomInset + 8,
          paddingTop: 14,
          backgroundColor: C.card,
          borderTopWidth: 1,
          borderTopColor: C.border,
        },
        tabBarIconStyle: { marginBottom: 6 },
        tabBarLabelStyle: { fontFamily: F.semiBold, fontSize: 12 },
        headerShown: false,
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Games',
          tabBarIcon: ({ color }) => (
            <TabIcon>
              <MaterialCommunityIcons name="chess-knight" size={28} color={color} />
            </TabIcon>
          ),
        }}
      />
      <Tabs.Screen
        name="tournaments"
        options={{
          title: 'Tournaments',
          tabBarIcon: ({ focused, color }) => (
            <TabIcon>
              <Ionicons
                name={focused ? 'trophy' : 'trophy-outline'}
                size={26}
                color={color}
              />
            </TabIcon>
          ),
        }}
      />
      <Tabs.Screen
        name="reader"
        options={{
          title: 'Reader',
          tabBarIcon: ({ focused, color }) => (
            <TabIcon>
              <Ionicons
                name={focused ? 'search' : 'search-outline'}
                size={24}
                color={color}
              />
            </TabIcon>
          ),
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: 'User',
          tabBarIcon: ({ focused, color }) => (
            <TabIcon>
              <Ionicons
                name={focused ? 'person' : 'person-outline'}
                size={24}
                color={color}
              />
            </TabIcon>
          ),
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: 'Settings',
          tabBarIcon: ({ focused, color }) => (
            <TabIcon>
              <Ionicons
                name={focused ? 'settings' : 'settings-outline'}
                size={24}
                color={color}
              />
            </TabIcon>
          ),
        }}
      />
      {/* Pushed from the User tab's game list, not a tab itself — href: null
          keeps it out of the tab bar row while it stays part of the Tabs
          navigator, so the bottom nav bar stays visible instead of being
          replaced by a full-screen stack push. */}
      <Tabs.Screen name="analysis/[id]" options={{ href: null }} />
    </Tabs>
  );
}
