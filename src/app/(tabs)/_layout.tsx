import { Tabs } from 'expo-router';
import { Pressable, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StockfishProvider } from '@/engine/StockfishProvider';
import { C, F } from '@/theme';

type IoniconsName = React.ComponentProps<typeof Ionicons>['name'];

// Icons only, no labels. The destinations are distinct enough as glyphs, and
// the text was the reason the bar needed two rows of height — dropping it hands
// that space back to the board above.
const TAB_PADDING_TOP = 6;
const TAB_CONTENT_HEIGHT = 30;
// One size for every tab now. The old per-tab sizes (28/26/24) existed to
// balance glyphs of different visual weight against their labels; with no labels
// they just read as an uneven row.
const TAB_ICON = 21;

// A common box so icons align by their centres rather than their tops.
function TabIcon({ children }: { children: React.ReactNode }) {
  return (
    <View style={{ height: TAB_ICON + 4, alignItems: 'center', justifyContent: 'center' }}>
      {children}
    </View>
  );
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

  // Bound to a local rather than returned directly so the provider can wrap it
  // without reindenting the whole navigator.
  const tabs = (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: C.accent,
        tabBarInactiveTintColor: C.subtext,
        // Plain, feedback-free tab buttons. The default button draws a
        // borderless Android ripple (a circle sized from the item's width, so it
        // spills past the short row and clips) plus an opacity fade elsewhere —
        // both looked off here. android_ripple={null} disables the ripple, and
        // passing no pressed style leaves the fade out too; the active tint
        // already signals which tab you're on.
        tabBarButton: ({ pressColor, pressOpacity, hoverEffect, href, ...props }) => (
          <Pressable
            {...(props as React.ComponentProps<typeof Pressable>)}
            android_ripple={null}
          />
        ),
        tabBarStyle: {
          // height tracks paddingTop — bumping the top padding alone would just
          // squeeze the icon row rather than lift it off the border.
          height: TAB_CONTENT_HEIGHT + TAB_PADDING_TOP + bottomInset,
          paddingBottom: bottomInset,
          paddingTop: TAB_PADDING_TOP,
          backgroundColor: C.card,
          borderTopWidth: 1,
          borderTopColor: C.border,
        },
        tabBarShowLabel: false,
        // marginBottom existed to sit the icon above its label; with no label it
        // just pushes the glyph off centre.
        tabBarIconStyle: { marginBottom: 0 },
        headerShown: false,
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Games',
          tabBarIcon: ({ color }) => (
            <TabIcon>
              <MaterialCommunityIcons name="chess-knight" size={TAB_ICON} color={color} />
            </TabIcon>
          ),
        }}
      />
      {/* Present for every account, premium or not. The screen behind it shows
          the upsell when the tier is missing — hiding the tab instead would
          change the shape of the app on sign-in, and nothing gets bought that
          nobody can see. */}
      <Tabs.Screen
        name="live"
        options={{
          title: 'Live',
          tabBarIcon: ({ focused, color }) => (
            <TabIcon>
              <Ionicons
                name={focused ? 'radio' : 'radio-outline'}
                size={TAB_ICON}
                color={color}
              />
            </TabIcon>
          ),
        }}
      />
      {/* Hidden until tournaments actually exist — href: null keeps the route
          registered (so links to it still resolve) but off the tab bar. */}
      <Tabs.Screen name="tournaments" options={{ href: null }} />
      <Tabs.Screen
        name="reader"
        options={{
          title: 'Study',
          tabBarIcon: ({ focused, color }) => (
            <TabIcon>
              <Ionicons
                name={focused ? 'book' : 'book-outline'}
                size={TAB_ICON}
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
                size={TAB_ICON}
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
                size={TAB_ICON}
                color={color}
              />
            </TabIcon>
          ),
        }}
      />
    </Tabs>
  );

  // One engine for the whole navigator, so the Study board and the games scan
  // share a single Stockfish instead of each starting their own.
  return <StockfishProvider>{tabs}</StockfishProvider>;
}
