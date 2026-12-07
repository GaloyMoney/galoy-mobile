import * as React from "react"

import { makeStyles, Text, useTheme } from "@rn-vui/themed"

import { GaloyIcon } from "@app/components/atomic/galoy-icon"
import CustomModal from "@app/components/custom-modal/custom-modal"
import { useI18nContext } from "@app/i18n/i18n-react"

type TransactionLabelNoticeModalProps = {
  isVisible: boolean
  onDismiss: () => void
}

/** Tells a self-custodial user, once, that a note to self stays on this phone. */
export const TransactionLabelNoticeModal: React.FC<TransactionLabelNoticeModalProps> = ({
  isVisible,
  onDismiss,
}) => {
  const { LL } = useI18nContext()
  const styles = useStyles()
  const {
    theme: { colors },
  } = useTheme()

  return (
    <CustomModal
      isVisible={isVisible}
      toggleModal={onDismiss}
      image={<GaloyIcon name="info" size={80} color={colors.accent} />}
      title={LL.TransactionDetailScreen.labelNoticeTitle()}
      body={
        <Text style={styles.body}>{LL.TransactionDetailScreen.labelNoticeBody()}</Text>
      }
      primaryButtonTitle={LL.common.okay()}
      primaryButtonOnPress={onDismiss}
      closeIconButtonAccessibilityLabel={LL.common.close()}
    />
  )
}

const useStyles = makeStyles(({ colors }) => ({
  body: {
    fontSize: 16,
    lineHeight: 22,
    textAlign: "center",
    color: colors.textOnBackground,
  },
}))
