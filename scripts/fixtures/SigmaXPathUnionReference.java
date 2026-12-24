import org.seimicrawler.xpath.JXDocument;
import java.nio.charset.StandardCharsets;
import java.io.ByteArrayInputStream;
import java.util.Base64;
import java.util.ArrayList;
import javax.xml.parsers.DocumentBuilderFactory;
import javax.xml.xpath.XPathFactory;
import javax.xml.xpath.XPathNodes;
import org.w3c.dom.Node;

// Reference inputs are fixed, synthetic text-only selectors. The output
// includes independent standard XPath results per operand for a pure JS merge.
class SigmaXPathUnionReference {
    static String b64(String v){return Base64.getEncoder().encodeToString(v.getBytes(StandardCharsets.UTF_8));}
    public static void main(String[] args) throws Exception {
        String html="<html><body><p>甲</p><p>乙</p><p>甲</p><p>丙|丁</p></body></html>";
        String[][] cases={
            {"order","//p[2]/text()","//p[1]/text()"},
            {"same-node","//p[1]/text()","//p[1]/text()"},
            {"same-value","//p[3]/text()","//p[1]/text()"},
            {"many-plus-one","//p/text()","//p[1]/text()"},
            {"quoted-pipe","//p[contains(text(),'丙|丁')]/text()","//p[2]/text()"},
            {"empty-operand","//missing/text()","//p[1]/text()","//p[2]/text()"}
        };
        var upstream=JXDocument.create(html);
        var factory=DocumentBuilderFactory.newInstance();
        factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl",true);
        factory.setFeature("http://xml.org/sax/features/external-general-entities",false);
        factory.setFeature("http://xml.org/sax/features/external-parameter-entities",false);
        var document=factory.newDocumentBuilder().parse(new ByteArrayInputStream(html.getBytes(StandardCharsets.UTF_8)));
        var xp=XPathFactory.newInstance().newXPath();
        for(String[] row:cases){
            String[] atoms=java.util.Arrays.copyOfRange(row,1,row.length);
            String rule=String.join(" | ",atoms);
            String expected=String.join("\n",upstream.selN(rule).stream().map(n->n.asString()).toList());
            System.out.print(row[0]+"\t"+b64(rule)+"\t"+b64(expected));
            for(String atom:atoms){
                XPathNodes nodes=xp.evaluateExpression(atom,document,XPathNodes.class);
                var strings=new ArrayList<String>();
                for(Node node:nodes)strings.add(node.getTextContent());
                System.out.print("\t"+b64(atom)+"\t"+strings.size());
                for(String s:strings)System.out.print("\t"+b64(s));
            }
            System.out.println();
        }
    }
}
