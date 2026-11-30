import { motion, useReducedMotion } from "framer-motion";

// Services and Gift Certificates share the established public-page entry.
export default function PublicPageContent({ children, className = "max-w-5xl" }) {
  const reduceMotion = useReducedMotion();
  return (
    <motion.div
      initial={{ opacity: 0, y: reduceMotion ? 0 : 24 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }}
      className={className}
    >
      {children}
    </motion.div>
  );
}
