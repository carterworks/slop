// Export functions, strings/xrefs, and a linear listing from the pi32v2 project.
// @category Analysis

import ghidra.app.script.GhidraScript;
import ghidra.program.model.data.DataType;
import ghidra.program.model.listing.Data;
import ghidra.program.model.listing.Function;
import ghidra.program.model.listing.Instruction;
import ghidra.program.model.symbol.Reference;
import java.io.File;
import java.io.PrintWriter;

public class ExportAnalysis extends GhidraScript {
    @Override
    public void run() throws Exception {
        String[] args = getScriptArgs();
        File output = new File(args[0]);
        output.mkdirs();

        try (PrintWriter out = new PrintWriter(new File(output, "functions.tsv"))) {
            out.println("address\tname\tbody_bytes\treferences");
            for (Function function : currentProgram.getFunctionManager().getFunctions(true)) {
                int references = 0;
                for (Reference ignored : getReferencesTo(function.getEntryPoint())) {
                    references++;
                }
                out.printf("%s\t%s\t%d\t%d%n", function.getEntryPoint(), function.getName(),
                    function.getBody().getNumAddresses(), references);
            }
        }

        try (PrintWriter out = new PrintWriter(new File(output, "strings.tsv"))) {
            out.println("address\tvalue\treferences");
            for (Data data : currentProgram.getListing().getDefinedData(true)) {
                Object value = data.getValue();
                if (!(value instanceof String)) {
                    continue;
                }
                StringBuilder references = new StringBuilder();
                for (Reference reference : getReferencesTo(data.getAddress())) {
                    if (references.length() > 0) references.append(',');
                    references.append(reference.getFromAddress());
                }
                String text = ((String) value).replace("\\", "\\\\")
                    .replace("\t", "\\t").replace("\r", "\\r").replace("\n", "\\n");
                out.printf("%s\t%s\t%s%n", data.getAddress(), text, references);
            }
        }

        try (PrintWriter out = new PrintWriter(new File(output, "listing.txt"))) {
            for (Instruction instruction : currentProgram.getListing().getInstructions(true)) {
                out.printf("%s  %-10s %s%n", instruction.getAddress(),
                    instruction.getMnemonicString(), instruction.toString());
            }
        }
    }
}
