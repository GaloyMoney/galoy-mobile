import React, { useState } from "react"
import { LayoutChangeEvent, View } from "react-native"
import Svg, { Path } from "react-native-svg"

import { makeStyles, useTheme } from "@rn-vui/themed"

/** Figma `torn-pattern` (33884:139088): an 18-high strip, a bite every 16. */
const EDGE_HEIGHT = 18
const BITE_PITCH = 16
const BITE_RADIUS = 5.5
/** Each bite's circle sits 0.5 above the strip's bottom, so the bite is a little
 *  more than a half circle. */
const BITE_CENTER_Y = 17.5
/** Flat edge Figma keeps outside the first and last bite at 320 wide. */
const MIN_SIDE_MARGIN = 2.5
/** How far the strip reaches up over the card, hiding its bottom corners. */
const TORN_EDGE_OVERLAP = 10.5

const BITE_HALF_CHORD = Math.sqrt(BITE_RADIUS ** 2 - (EDGE_HEIGHT - BITE_CENTER_Y) ** 2)

/**
 * Whole bites only, centred, so both ends of the edge match on every width.
 * At 320 this is Figma's 20 bites with 2.5 flat at each end.
 */
export const tornEdgePath = (width: number): string => {
  const biteSpan = BITE_RADIUS * 2
  const count = Math.floor((width - biteSpan - MIN_SIDE_MARGIN * 2) / BITE_PITCH) + 1
  if (count < 1) return `M0 0H${width}V${EDGE_HEIGHT}H0Z`

  const span = (count - 1) * BITE_PITCH + biteSpan
  const firstCenter = (width - span) / 2 + BITE_RADIUS

  const bites = Array.from({ length: count }, (_, i) => {
    const center = firstCenter + (count - 1 - i) * BITE_PITCH
    return (
      `H${center + BITE_HALF_CHORD}` +
      `A${BITE_RADIUS} ${BITE_RADIUS} 0 1 0 ${center - BITE_HALF_CHORD} ${EDGE_HEIGHT}`
    )
  })

  return `M0 0H${width}V${EDGE_HEIGHT}${bites.join("")}H0Z`
}

/** The torn-paper bottom of the receipt card, in the card's own colour. */
export const ReceiptTornEdge: React.FC = () => {
  const styles = useStyles()
  const {
    theme: { colors },
  } = useTheme()
  const [width, setWidth] = useState(0)

  const onLayout = (event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width)

  return (
    <View style={styles.edge} onLayout={onLayout} pointerEvents="none">
      {width > 0 && (
        <Svg width={width} height={EDGE_HEIGHT}>
          <Path d={tornEdgePath(width)} fill={colors.surfaceStatic} />
        </Svg>
      )}
    </View>
  )
}

const useStyles = makeStyles(() => ({
  edge: {
    height: EDGE_HEIGHT,
    marginTop: -TORN_EDGE_OVERLAP,
  },
}))
