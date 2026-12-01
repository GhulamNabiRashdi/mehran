declare module "*.css";
declare module "*?worker&inline" { const W: { new (): Worker }; export default W; }
declare module "*.svg?raw" { const text: string; export default text; }
