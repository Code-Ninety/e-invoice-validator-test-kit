/** The part of SaxonJS that the reference run uses; the package brings no types. */
declare module 'saxon-js' {
  const saxon: {
    transform(
      options: {
        stylesheetFileName: string;
        sourceText: string;
        destination: 'serialized';
      },
      execution: 'async',
    ): Promise<{ principalResult: string }>;
  };
  export default saxon;
}
