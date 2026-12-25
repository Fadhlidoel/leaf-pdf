export {
  dataUrlToUint8Array,
  deleteSavedSignature,
  exportCanvasToSignaturePng,
  loadSavedSignatures,
  processUploadedSignatureImage,
  removeWhiteBackground,
  renderTypedSignatureToPng,
  saveSignatureToLocal,
  SIGNATURE_INK_COLORS,
  SIGNATURE_STYLE_PRESETS,
  trimTransparentCanvas,
} from './signatureService.ts';
export type {
  RenderedSignaturePng,
  SavedSignature,
  SignatureSourceKind,
  SignatureStyleId,
  SignatureStylePreset,
} from './signatureService.ts';
