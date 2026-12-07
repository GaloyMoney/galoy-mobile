import React from "react"
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text as RNText,
  View,
} from "react-native"
import { act, fireEvent, render, screen } from "@testing-library/react-native"

import { MenuSelect, MenuSelectItem } from "@app/components/menu-select"

jest.mock("@app/components/atomic/galoy-icon", () => ({
  GaloyIcon: ({ name, ...props }: { name: string }) => (
    <View {...props} testID={`galoy-icon-${name}`} />
  ),
}))

jest.mock("@rn-vui/themed", () => {
  const colors = { success: "#00AA00" }
  const ListItem = ({
    children,
    onPress,
  }: {
    children: React.ReactNode
    onPress: () => void
  }) => (
    <Pressable testID="menu-select-row" onPress={onPress}>
      {children}
    </Pressable>
  )
  ListItem.Title = function Title({ children }: { children: React.ReactNode }) {
    return <RNText>{children}</RNText>
  }
  return {
    ListItem,
    useTheme: () => ({ theme: { colors } }),
    makeStyles:
      (factory: (theme: { colors: typeof colors }, props: object) => object) =>
      (props: object) =>
        factory({ colors }, props),
  }
})

/** The parent's value flips before onChange resolves, the way the Apollo cache write
 *  re-renders the display currency screen while the mutation promise is still pending. */
const Harness: React.FC<{ pending: Promise<void> }> = ({ pending }) => {
  const [value, setValue] = React.useState("USD")
  const onChange = (next: string) => {
    setValue(next)
    return pending
  }
  return (
    <MenuSelect value={value} onChange={onChange}>
      <MenuSelectItem value="USD">USD</MenuSelectItem>
      <MenuSelectItem value="EUR">EUR</MenuSelectItem>
    </MenuSelect>
  )
}

describe("MenuSelect item icon", () => {
  it("never shows the spinner and the checkmark together while a change is pending", async () => {
    let resolve: () => void = () => {}
    const pending = new Promise<void>((r) => {
      resolve = r
    })
    const { getAllByTestId, queryAllByTestId } = render(<Harness pending={pending} />)

    fireEvent.press(getAllByTestId("menu-select-row")[1])

    expect(screen.UNSAFE_queryAllByType(ActivityIndicator)).toHaveLength(1)
    expect(queryAllByTestId("galoy-icon-check-circle")).toHaveLength(0)

    await act(async () => {
      resolve()
      await pending
    })

    expect(screen.UNSAFE_queryAllByType(ActivityIndicator)).toHaveLength(0)
    expect(queryAllByTestId("galoy-icon-check-circle")).toHaveLength(1)
  })

  it("keeps the icon slot a fixed 18x18 square so the row height can't change", () => {
    const { getByTestId } = render(<Harness pending={Promise.resolve()} />)

    let iconSlot = getByTestId("galoy-icon-check-circle").parent
    while (iconSlot && !iconSlot.props.style) iconSlot = iconSlot.parent
    expect(StyleSheet.flatten(iconSlot?.props.style)).toMatchObject({
      width: 18,
      height: 18,
    })
  })
})
