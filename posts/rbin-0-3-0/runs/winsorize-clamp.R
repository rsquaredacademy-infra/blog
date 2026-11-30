# rbin 0.3.0 release post: winsorized fit and scoring with clamp endpoints
# Run unchanged against CRAN 0.2.1 and CRAN 0.3.0:
#   Rscript winsorize-clamp.R "<library path>"
lib <- commandArgs(trailingOnly = TRUE)[1]
if (!is.na(lib) && nzchar(lib)) .libPaths(lib)
suppressWarnings(library(rbin))

cat("rbin", as.character(packageVersion("rbin")), "\n\n")

d <- mbank[, c("balance", "y")]

cat("Balance range:", min(d$balance), "to", max(d$balance), "\n\n")

bins <- rbin_winsorize(
  d, y, balance,
  bins = 4,
  min_val = 0, max_val = 5000
)
print(bins)

cat("\nScoring balances outside the training range:\n")
new_data <- data.frame(balance = c(-500, 0, 400, 5000, 9000))
tryCatch(
  print(rbin_create(new_data, balance, bins)),
  error = function(e) cat("Error:", conditionMessage(e), "\n")
)
