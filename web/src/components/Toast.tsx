import { Toast, ToastDescription, ToastRegion, ToastTitle, createToaster } from '@ui-sdk/react/toast'

export const toaster = createToaster()

export function showToast(title: string, description?: string) {
  toaster(title, description ? { description } : undefined)
}

export function ToastHost() {
  return (
    <ToastRegion toaster={toaster} className="toast-region">
      {() => (
        <Toast className="toast">
          <ToastTitle />
          <ToastDescription />
        </Toast>
      )}
    </ToastRegion>
  )
}
