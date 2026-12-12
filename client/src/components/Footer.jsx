const Footer = () => (
  <footer className="mt-8 border-t border-slate-200 bg-white/70 dark:border-slate-800 dark:bg-slate-950/70">
    <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-1 px-4 py-4 text-xs text-slate-500 dark:text-slate-400 sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
      <span>© {new Date().getFullYear()} SmartStock</span>
      <span className="hidden sm:inline">Inventory, sales, and customer operations</span>
    </div>
  </footer>
);

export default Footer;
